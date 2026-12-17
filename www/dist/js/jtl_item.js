/*
 * JTL Item v1.3.0 - http://apex.world/plugins/
 *
 * Licensed under MIT License (MIT)
 * Jorge Rimblas © 2017-2020
*/

$.widget( "ui.jtlItem", {
 
  // Default options.
  options: {
     lang: "en",
     lang_codes: [],  // ["en","fr","es"]
     messages: null,
     itemName: '',
     fieldSize: 30,
     fieldRows: 5,
     fieldMaxLength: 80,
     dialogTitle: null
  },

  // Logging for "regular" text elements
  log: function() {
    var args = Array.prototype.join.call( arguments, ', ' );
    apex.debug.message(4, "jtlitem:", args);
  },
  // Enhanced log
  // accepts 2 objects for logging
  elog: function(p1,p2) {
    apex.debug.message(4, "jtlitem:", p1, p2);
  },

  _topApex: apex.util.getTopApex(),


  _createPrivateStorage: function() {
     var uiw = this,
         DIALOG_POPUP_CLASS = 'jtlitem-dialog';

     uiw._item$ = $('#' + uiw.options.itemName);

     // Event namespace of this instance: _destroy unbinds exactly what _create bound.
     uiw._ns = '.jtl' + String(uiw.options.itemName).replace(/[^\w$-]/g, '_') + '_' + uiw.uuid;

     uiw._values = {
        fieldSize: 30,
        fieldMaxLength: 80,
        dataJSON: {},
        curr_lang_index: 0,
        languages: {},
        // No prototype: a language code such as "toString" or "__proto__" finds no inherited value.
        tagMap: Object.create(null),
        messages: JSON.parse(uiw.options.messages),
        totalLanguages: 0,
        disabled: false,
        newRecord: false,
        // Each language's translation as loaded ({present, tl}), the item's text on show with
        // the translation behind it ({present, tl, text}), and the same for each popup field.
        // Text left as shown, or typed back to the loaded text, keeps that translation: see
        // _writeTranslation. The language we write to is always options.lang.
        loaded: Object.create(null),
        shown: null,
        // The text the item shows while our language has no translation (_rememberLoaded).
        untranslatedText: "",
        popupShown: Object.create(null),
        popupClass: DIALOG_POPUP_CLASS,
        popupSEL: 'div.' + DIALOG_POPUP_CLASS,
        controllerMode: uiw.options.controllerMode
     };

     uiw._elements = {
        $window: {},
        $document: {},   // the top document: only the translations popup lives there
        $pageWindow: {},
        $page: {},       // the document of the page that renders the item
        $body: {},
        $itemset: {},
        $mlsButton: {},
        $ig: {},
        $grid: {},
        $dialog: {},
        $dialogContent: {},
        $saveButton: {},
        $cancelButton: {},
        $buttonContainer: {}
     };
  },



  _create: function() {
    var uiw = this,
        initJSON = {};

    // Options are already merged and stored in this.options (or uiw.options)
    uiw.log("_create");
    uiw.log(uiw.options.itemName);

    uiw._addCSSToTopLevel();

    uiw._createPrivateStorage();
    uiw._initElements();
    uiw._initBaseElements();


    try {uiw._values.languages = JSON.parse(uiw.options.lang_codes);}
    catch (e) {console.error("The defined languages are not formatted correctly. See Shared Componets > Components Settings > JTL Item [Plug-in]", uiw.options.lang_codes);}
    uiw._values.totalLanguages = uiw._values.languages.length;

    if (!uiw._values.controllerMode || uiw.element.data("value") ) {
      // We are an not an IG column (where the value is set via displayValueFor) 
      // or we are an item with an initial value
      initJSON = uiw.element.data("value");
    }

    // set the fresh list of languages
    uiw._initDataJSON(initJSON);

    // Which position language are we using
    uiw._values.curr_lang_index = uiw._getLanguageIndex(uiw.options.lang);

    // The text the page rendered may be another language's (data-fallback-lang: ours is
    // missing), or our translation without what the item cannot show, such as a line break
    // in a text input. Unedited, it is never saved: the translation behind it is kept.
    uiw._rememberLoaded();
    uiw._rememberShown();

    // The value the page rendered: isChanged compares the current value with it, so an edit
    // made only in the translations popup (a French or German text) counts as a change.
    uiw._values.loadedValue = JSON.stringify(uiw._values.dataJSON);

    // Sync our JSON data-value attribute with the actual value in the correct language, but
    // also during page submit to make sure we submit the correct value. The submit event is
    // triggered on the document of the page that renders the item, not on the top document
    // (which a drawer or dialog page does not submit through). Every registration carries
    // this instance's namespace so that _destroy can remove it.
    uiw._item$
       .bind('change' + uiw._ns, {uiw: uiw}, uiw._syncJSONdata);
    uiw._elements.$page
       .bind('apexbeforepagesubmit' + uiw._ns, {uiw: uiw}, uiw._syncJSONdata);

    // A page that goes away (a closed drawer) releases the widget. A page that is only
    // frozen for the back/forward cache (persisted) may come back and keeps it.
    uiw._elements.$pageWindow
       .on('pagehide' + uiw._ns, function(event) {
          if (!(event.originalEvent && event.originalEvent.persisted)) {
             uiw.destroy();
          }
       });

    uiw._elements.$mlsButton
       .bind('click', {uiw: uiw}, uiw._handleOpenClick);

    // Init APEX pageitem functions
    uiw._initApexItem();

    // apex.jQuery(window).on("theme42ready", function() {
    uiw._elements.$pageWindow.on("interactivegridviewmodelcreate" + uiw._ns, function(event, ui) { // will this work for multiple IG?
      // init the grid values, but wait until the grid is ready
      uiw._initGridConfig();
    });

  },


  // Remove every registration _create made on a document or window that outlives the widget.
  _destroy: function() {
    var uiw = this;

    uiw._item$.unbind(uiw._ns);
    uiw._elements.$page.unbind(uiw._ns);
    uiw._elements.$pageWindow.off(uiw._ns);
    uiw._elements.$mlsButton.unbind('click', uiw._handleOpenClick);
  },


  _initGridConfig: function () {
    var uiw = this,
        region = apex.region.findClosest(uiw._item$[0]);

    uiw.log("_initGridConfig");
    uiw.elog("uiw._item$", uiw._item$);
    uiw.elog("region", region);

    if (uiw._values.controllerMode) {
      // uiw._elements.$grid = region.widget().interactiveGrid("getCurrentView");
      uiw._elements.$ig = region.widget().interactiveGrid();
      uiw._elements.$grid = region.widget().interactiveGrid("getViews").grid;
      uiw.elog("_elements.$grid:", uiw._elements.$grid);

/*
      region.widget().on("interactivegridsave", function() {
        // Would like to call clearSelection() instead, but can't figure out how.
        // Turn edit off to force a fresh load of data again.
        // Yes, this is a total hack, and would love to learn of a better approach
        uiw._elements.$grid.setEditMode(false);
      });
*/

    }
    else {
      uiw.log("not an IG");
    }

  },


  _resetFocus: function () {
    var uiw = this;

    uiw.log("_resetFocus");

    if (uiw._values.controllerMode) {  // are we inside a grid?
      // Since we have a apex.item().getPopupSelector this code is really not necessary
      // but it seems to provide a much better user experience becase once the popup closes
      // we're back editing the cell as opposed to having to force the editing.

      // uiw.elog("uiw._elements.$grid", uiw._elements.$grid);
      // uiw.elog("uiw._elements.$ig", uiw._elements.$ig);

      try {
        // find our column in the grid
        // Thank you to Menno Hoogendijk for portions of this code
        // https://github.com/mennooo/orclapex-modal-lov

        var recordId = uiw._elements.$grid.model.getRecordId(uiw._elements.$grid.view$.grid('getSelectedRecords')[0]);
        var column = uiw._elements.$ig.interactiveGrid('option').config.columns.filter(function (column) {
          return column.staticId === uiw.options.itemName;
        })[0];
        // go to our cell and focus it      
        uiw._elements.$grid.view$.grid('gotoCell', recordId, column.name);
        uiw._elements.$grid.focus();
      }
      catch (e) {
        console.warn("There were problems trying to refocus on the cell being edited");
      }

    } else {
      // we are not in a grid, so focus the item that called us
      uiw._item$.trigger('focus');
    }
  },




  _initApexItem: function () {
    var uiw = this;

    uiw.log("_initApexItem", "Registering with apex.item.create for " + uiw.options.itemName);
    // Set and get value via apex functions
    apex.item.create(uiw.options.itemName, {

       setValue: function(pValue, pDisplayValue) {
          var text;

          uiw.log( "apex.item.setValue", pValue, pDisplayValue);

          // The JSON in pValue is the source of truth for every translation
          uiw._initDataJSON(JSON.parse(pValue || "{}"));

          // The new JSON may order its languages differently or leave ours out,
          // so find our language again. The change and submit handlers write the
          // item text into that position (see _syncJSONdata).
          uiw._values.curr_lang_index = uiw._getLanguageIndex(uiw.options.lang);

          // Show the translation of the current language. Only when the JSON has
          // none do we use the display value, or an empty string without one.
          text = uiw._getTL(uiw.options.lang);
          if (text === undefined || text === null) {
              text = pDisplayValue || "";
          }

          // Always pass the text: .val() without an argument is a getter that
          // leaves the previous text in the item for the change handler to save.
          uiw._item$.val(text);

          // The new JSON is what an unedited text keeps (a display value on show for a
          // language the JSON lacks is never saved as ours).
          uiw._rememberLoaded();
          uiw._rememberShown();
       },
       getValue: function() {
          // Text typed into the item without a change event yet is part of the value
          uiw._syncJSONdata();
          return JSON.stringify(uiw._values.dataJSON);
       },
       isChanged: function() {
          // In an Interactive Grid the grid's model tracks changes, row by row
          if (uiw._values.controllerMode) {
             return false;
          }
          return uiw._values.loadedValue !== this.getValue();
       },
       setFocus: function() {
          uiw._item$.trigger("focus");
       },
       enable: function() {
          uiw.enable();
       },
       disable: function() {
          uiw.disable();
       },
       getPopupSelector: function() {
          return uiw._values.popupSEL;
       },
       displayValueFor: function (pValue) {
          var prevjtlJSON = {},
              prevNewRecord,
              prevLangIndex,
              jtlJSON = {},
              returnValue;
          // The IG calls this code to set the initial display values
          uiw.log("apex.item.displayValueFor", pValue);
          if (pValue) {
            try { // just protect us if the JSON is invalid
              jtlJSON = JSON.parse(pValue);
            }
            catch (e) {
            }


          }
          // displayValueFor should NOT change state, so store everything that
          // _initDataJSON changes (it also sets newRecord) and restore it below
          prevjtlJSON = uiw._values.dataJSON;  // store the prev value
          prevNewRecord = uiw._values.newRecord;
          prevLangIndex = uiw._values.curr_lang_index;
          uiw._initDataJSON(jtlJSON);
          returnValue = uiw._getTL(uiw.options.lang);
          // Restore the list itself: _initDataJSON would seed an empty one with every language
          uiw._values.dataJSON = prevjtlJSON;
          uiw._syncLanguageMap();
          uiw._values.newRecord = prevNewRecord;
          uiw._values.curr_lang_index = prevLangIndex;

          // Return plain text: IG escapes it through metadata.escape_output = true.
          // Escaping here as well would double-escape translations.
          return returnValue;
       }
    });

  },



  // Thank you to Menno Hoogendijk for this code
  // https://github.com/mennooo/orclapex-modal-lov
  _addCSSToTopLevel: function () {
    var uiw = this;
    // CSS file is always present when the current window is the top window, so do nothing
    if (window === window.top) {
      return;
    }
    var cssSelector = 'link[rel="stylesheet"][href*="jtl_item"]';

    // Check if file exists in top window
    if (uiw._topApex.jQuery(cssSelector).length === 0) {
      uiw._topApex.jQuery('head').append($(cssSelector).clone());
    }
  },


  _initElements: function() {
     var uiw = this;

     uiw._elements.$window = uiw._topApex.jQuery(window);
     uiw._elements.$document = uiw._topApex.jQuery(window.top.document);
     uiw._elements.$body = uiw._topApex.jQuery(window.top.document.body);

     // The page that renders the item: its document receives the submit event.
     uiw._elements.$pageWindow = apex.jQuery(window);
     uiw._elements.$page = apex.jQuery(document);

  },


  _initDialogElements: function() {
     var uiw = this;

     uiw._elements.$dialogContent = uiw._topApex.jQuery('div.jtlitem-content');
     uiw._elements.$saveButton = uiw._topApex.jQuery('button.jtlitem-save-button');
     uiw._elements.$cancelButton = uiw._topApex.jQuery('button.jtlitem-cancel-button');

  },


  _initBaseElements: function() {
     var uiw = this;

     uiw.log( "_initBaseElements");
     uiw.elog( "element", uiw.element);

     uiw._values.fieldSize = uiw.options.itemType === "TEXT"? uiw._item$.attr("size") : uiw._item$.attr("cols");
     if (uiw.options.itemType === "TEXTAREA") {
       uiw._values.fieldRows = uiw._item$.attr("rows");
     }
     uiw._values.fieldMaxLength = uiw._item$.attr("maxlength");

     // Starting with APEX 18.1 the item set is the itemWrapper class
     uiw._elements.$itemset = uiw._item$.parent();
     uiw._elements.$mlsButton = uiw._elements.$itemset.find('button.jtlitem-modal-open');
  },


  // _syncLanguageMap initis the base data for _getTL
  // It creates a map of language codes and their values for fast access
  _syncLanguageMap: function() {
     var uiw = this,
         i = null,
         tags = {};

     uiw.log( "_syncLanguageMap");
     tags = uiw._values.dataJSON;

     // http://mattsnider.com/how-to-efficiently-search-a-json-array/
     uiw._values.tagMap = Object.create(null);
     for (i = 0; tags.length > i; i += 1) {
         uiw._values.tagMap[tags[i].l] = tags[i].tl;
         // console.log(i, "[" + tags[i].l + "] = ", tags[i].tl)
     }
      
  },


  // get the language value for a given language code
  _getTL: function(langCode) {
     var uiw = this;
     return uiw._values.tagMap[langCode];
  },


  // get the index position of a language code in the dataJSON, or -1 if it's not there
  _getLanguageIndex: function(langCode) {
     var uiw = this,
         j = uiw._values.dataJSON,
         i = null,
         idx = -1;

     for (i = 0; j.length > i && idx == -1; i += 1) {
       if (j[i].l === langCode) {
         idx = i;
       }
     }
     return idx;
  },



  // expects a jtlJSON structure or an empty object
  _initDataJSON: function(jtlJSON){
     var uiw = this,
         jsonData = [],
         input_data = jtlJSON || {};

         uiw.log("_initDataJSON");
         uiw.elog({input_data});

     if (apex.jQuery.isEmptyObject(input_data)) {
        uiw.log("Initializing with empty value");

        // The record is empty so we build a 
        // build JSON with this structure to seed it:
        //  [ {"l": "us", "tl": "Project Analysis"}
        //  , {"l": "fr", "tl": "Analyse de projet"}
        //  , {"l": "es", "tl": "Analisis de projecto"}]
        uiw._values.languages.forEach(function(l) {
           jsonData.push({"l": l, "tl": ""});
        });

        uiw._values.dataJSON = jsonData;
        uiw._values.newRecord = true;
     }
     else {
       // Only an array holds translations: a scalar such as "Legacy name" holds none, and
       // keeping it would break the first write (push).
       uiw._values.dataJSON = Array.isArray(input_data) ? input_data : [];
       uiw._values.newRecord = false;
     }

     uiw._syncLanguageMap();

  },


  // Maintains the JTL JSON data in sync.
  // if creating a new record, all the entered values are used for ALL the languages
  // otherwise the entered value goes into the curr_lang_index only
  _syncJSONdata: function(eventObj) {
     // var uiw = eventObj.data.uiw,
     var uiw;

     if (typeof eventObj != "undefined") {
        // we were call from an event
        uiw = eventObj.data.uiw;
     }
     else {
        // direct call
        uiw = this;
     }
     uiw.log("_syncJSONdata");

     if (uiw._values.newRecord) {
        // On new record we want to save the new entered value into the ALL the
        // records in the JSON structure
        for (var i = uiw._values.totalLanguages - 1; i >= 0; i--) {
          uiw._values.dataJSON[i].tl = uiw._item$.val();
        }
     }
     else {
        // The text goes into the current language (options.lang, never the language of a
        // fallback text on show), which gets an entry if the JSON has none.
        uiw._writeTranslation(uiw.options.lang, uiw._item$.val(), uiw._values.shown);
        uiw._values.curr_lang_index = uiw._getLanguageIndex(uiw.options.lang);
     }

     uiw._syncLanguageMap();
  },


  // Write the text of a field into a language's translation. Text left as the field showed it
  // (shown) keeps the translation behind it, and text equal to the loaded translation's restores
  // that translation: a null, a line break the field cannot show, or no entry at all for a
  // language the item was loaded without. Any other text is the translation.
  _writeTranslation: function(lang, text, shown) {
     var uiw = this,
         idx = uiw._getLanguageIndex(lang),
         loaded = uiw._values.loaded[lang] || {present: false},
         keep;

     if (shown && text === shown.text) {
        keep = shown;
     } else if (text === uiw._fieldText(loaded.tl)) {
        keep = loaded;
     } else {
        keep = {present: true, tl: text};
     }

     if (!keep.present) {
        if (idx >= 0) {
           uiw._values.dataJSON.splice(idx, 1);
        }
     } else if (idx >= 0) {
        uiw._values.dataJSON[idx].tl = keep.tl;
     } else {
        uiw._values.dataJSON.push({"l": lang, "tl": keep.tl});
     }
  },


  // The text a field of this item shows for a translation: a text input drops line breaks,
  // a textarea normalizes them, and no translation shows as "".
  _fieldText: function(translation) {
     var field;

     if (translation === undefined || translation === null) {
        return "";
     }
     field = document.createElement(this.options.itemType === "TEXT" ? "input" : "textarea");
     field.value = String(translation);
     return field.value;
  },


  // Remember each language's translation as loaded. The first entry of a language is the one
  // the item writes to (_getLanguageIndex). Remember too what the item shows while our language
  // has no translation: the text loaded with none (a fallback text, or ""), else "".
  _rememberLoaded: function() {
     var uiw = this,
         tags = uiw._values.dataJSON,
         ours,
         i;

     uiw._values.loaded = Object.create(null);
     for (i = 0; tags.length > i; i += 1) {
        if (!(tags[i].l in uiw._values.loaded)) {
           uiw._values.loaded[tags[i].l] = {present: true, tl: tags[i].tl};
        }
     }
     ours = uiw._values.loaded[uiw.options.lang];
     uiw._values.untranslatedText =
        (ours && ours.tl !== undefined && ours.tl !== null) ? "" : uiw._item$.val();
  },


  // Remember the item's text on show and the translation behind it: none when the text is
  // another language's (a fallback display).
  _rememberShown: function() {
     var uiw = this,
         idx = uiw._getLanguageIndex(uiw.options.lang);

     uiw._values.shown = {
        present: idx >= 0,
        tl: idx >= 0 ? uiw._values.dataJSON[idx].tl : undefined,
        text: uiw._item$.val()
     };
  },



  _initDialogButtons: function() {
     var uiw = this;

     uiw._elements.$cancelButton
        .bind('click', {uiw: uiw}, uiw._handleCancelButtonClick);

     uiw._elements.$saveButton
        .bind('click', {uiw: uiw}, uiw._handleSaveButtonClick);

  },



  _handleCancelButtonClick: function(eventObj) {
     var uiw = eventObj.data.uiw;

     // if the dialog opens, we're not a new record any more
     uiw._values.newRecord = false;

     uiw._elements.$dialog.dialog('close'); // this should cascade to remove the dialog

  },



  _handleSaveButtonClick: function(eventObj) {
     var uiw = eventObj.data.uiw,
         display_value;

     uiw._elements.$dialogContent.find('.jtlitem-value').each(function(i,el){
        // loop through all dialog elements and store translations
        // back into the dataJSON structure.
        // Find each language by its code: the JSON may order its languages
        // differently than the configuration, leave some out or have more.
        // A field left as it opened keeps its translation (see _writeTranslation).
        uiw._writeTranslation(el.dataset.lang, el.value, uiw._values.popupShown[el.dataset.lang]);
     });

     uiw._syncLanguageMap();

     // we're done "saving" back from the dialog, clear the newRecord flag
     uiw._values.newRecord = false;

     // the positions of the languages may have changed, find ours again
     uiw._values.curr_lang_index = uiw._getLanguageIndex(uiw.options.lang);

     // Show our translation. With none (a cleared field restored a null or no entry), show what
     // the item showed for none, never the text of the translation just cleared.
     display_value = uiw._getTL(uiw.options.lang);
     if (display_value === undefined || display_value === null) {
        display_value = uiw._values.untranslatedText;
     }
     uiw._item$.val(display_value);
     uiw._rememberShown();
     uiw._signalChange();

     uiw._elements.$dialog.dialog('close'); // this should cascade to remove the dialog
  },


  _signalChange: function() {
     var uiw = this;

     // Need to use apex.jQuery for the events to register with the DA framework
     apex.jQuery(uiw._item$[0]).trigger('change');
  },


  _handleOpenClick: function(eventObj) {
     var uiw = eventObj.data.uiw;

     uiw.log("_handleOpenClick");

     uiw._syncJSONdata(eventObj);
     uiw._showDialog();
  },


  // Create an element of the top document, where the popup lives. Each value becomes an
  // attribute value or the element's text, never markup; an attribute without a value is left out.
  _topElement: function(tagName, attributes, text) {
     var element = this._elements.$body[0].ownerDocument.createElement(tagName);

     $.each(attributes || {}, function(name, value) {
        if (value !== undefined && value !== null) {
           element.setAttribute(name, String(value));
        }
     });
     if (text !== undefined && text !== null) {
        element.textContent = String(text);
     }
     return element;
  },


  // Build a language-name formatter in the item's session language, or null when unsupported.
  _languageNames: function() {
     var uiw = this;

     if (typeof Intl === 'undefined' || typeof Intl.DisplayNames !== 'function') {
        return null;
     }
     try {
        return new Intl.DisplayNames([uiw.options.lang], { type: 'language', fallback: 'none' });
     }
     catch (e) {
        return null;
     }
  },


  // Return the display name for a language code, falling back to the code itself when unknown or invalid.
  _languageName: function(displayNames, lang) {
     var code = String(lang),
         name;

     if (displayNames) {
        try {
           name = displayNames.of(code);
        }
        catch (e) {
           name = undefined;
        }
     }
     return name ? String(name) : code;
  },


  _showDialog: function() {
     var uiw = this,
         DIALOG_CLASS = 'ui-dialog',  // we prefer it to 'ui-dialog--apex' to avoid re-centering
         messages = uiw._values.messages,
         displayNames = uiw._languageNames(),
         idPrefix = uiw._ns.replace(/^\./, '').replace(/[^\w-]/g, '_'),
         make = function(tagName, attributes, text) {
            return uiw._topElement(tagName, attributes, text);
         },
         rows = make('tbody'),
         heading = make('tr'),
         table = make('table', {'class': 't-Report-report', summary: 'Available Translations'}),
         cancelButton = make('button', {type: 'button', 'class': 'jtlitem-cancel-button t-Button'}),
         saveButton = make('button', {type: 'button', 'class': 'jtlitem-save-button t-Button t-Button--hot'}),
         buttons = make('div', {'class': 'jtlitem-button-container'}),
         content = make('div', {'class': 'jtlitem-content'}),
         container = make('div', {'class': 'jtlitem-container ui-widget'}),
         popup = make('div', {'class': uiw._values.popupClass}),
         dialogPosition;

     uiw.log("_showDialog");


     if (uiw._values.controllerMode || !apex.jQuery.isEmptyObject(uiw._elements.$grid)) {
        uiw.log('we didn\'t get a hold of the grid, maybe try again');
        uiw._initGridConfig();
     }

     // The popup is built from elements: a language code, a message, a translation or a field
     // size is set as text or as an attribute value, so none of them can add markup.
     heading.append(
        make('th', {'class': 't-Report-colHead'}, messages.languageLabel),
        make('th', {'class': 't-Report-colHead u-tL'}, messages.languageValue)
     );
     rows.append(heading);

     uiw._values.popupShown = Object.create(null);
     $.each(uiw._values.languages, function( index, lang ) {
       // the translation of this language, the JSON may not have one
       var stored = uiw._getTL(lang),
           translation = stored,
           fieldId = idPrefix + '_' + index,
           langName = uiw._languageName(displayNames, lang),
           field,
           row = make('tr', {'class': lang === uiw.options.lang ? 'selected' : null}),
           langCell = make('td', {'class': 't-Report-cell t-Form-inputContainer u-tC'}),
           valueCell = make('td', {'class': 't-Report-cell t-Form-inputContainer u-tL'});

       if (translation === undefined || translation === null) {
         translation = "";
       }

       if (uiw.options.itemType === "TEXT") {
         field = make('input', {
            id: fieldId,
            type: 'text',
            'class': 'text_field apex-item-text jtlitem-value',
            'data-lang': lang,
            value: translation,
            size: uiw._values.fieldSize,
            maxlength: uiw._values.fieldMaxLength
         });
       }
       else {
         field = make('textarea', {
            id: fieldId,
            'class': 'textarea apex-item-textarea jtlitem-value',
            'data-lang': lang,
            cols: uiw._values.fieldSize,
            rows: uiw._values.fieldRows,
            maxlength: uiw._values.fieldMaxLength
         }, translation);
       }
       valueCell.append(field);
       // Apply Changes keeps this translation while the field still shows this text
       uiw._values.popupShown[lang] = {
          present: uiw._getLanguageIndex(lang) >= 0,
          tl: stored,
          text: field.value
       };

       langCell.append(make('label', {'for': fieldId}, langName));
       row.append(langCell, valueCell);
       rows.append(row);
     });
     table.append(rows);

     cancelButton.append(make('span', {'class': 't-Button-label'}, messages.cancelButton));
     saveButton.append(
        make('span', {'class': 't-Button-label'}, messages.applyChanges),
        ' ',
        make('span', {'class': 't-Icon t-Icon--right fa fa-check'})
     );
     buttons.append(cancelButton, ' ', saveButton);
     content.append(table);
     container.append(buttons, content);
     popup.append(container);

     uiw._elements.$body.append(popup);

     // ready a dialog container by creating a div
     // uiw._elements.$dialog = $(popupSEL);
     uiw._elements.$dialog = uiw._topApex.jQuery(uiw._values.popupSEL);

     // dialogPosition = uiw._item$.offset();  // position next to the item
     if (window === window.top) {
        dialogPosition = { my: "left", at: "left center", of: uiw._item$[0] };  // position next to the item
     }
     else {
        // position based on the dialog (centered!)
        dialogPosition = { my: "center center", at: "center center", of: uiw._topApex.jQuery('.'+DIALOG_CLASS)[0] };
     }

     // open created div as a dialog
     uiw._elements.$dialog.dialog({
         closeOnEscape: true,
         title:         uiw.options.dialogTitle,
         autoResize:    true,
         minWidth:      400,
         minHeight:     250,
         width:         'auto',
         height:        'auto',
         modal:         true,
         dialogClass:   DIALOG_CLASS,
         position:      dialogPosition,
         open: function() {
            // uiw._topApex.navigation.beginFreezeScroll();
            uiw._initDialogElements();
            uiw._initDialogButtons();

            // Focus on the first value of the current language 
            uiw._elements.$dialogContent.find('tr.selected .jtlitem-value').trigger('focus');
         },
         close: function() {

            // $(this).dialog('destroy');
            uiw._elements.$dialog.remove();
            uiw._elements.$document.find(uiw._values.popupSEL).remove();
            // uiw._topApex.navigation.endFreezeScroll();

            uiw._resetFocus();
         }
       })
       .on('keydown', function(evt) {
           if (evt.keyCode === $.ui.keyCode.ESCAPE) {
               uiw._elements.$dialog.dialog('close');
           }                
           evt.stopPropagation();
       });


  },


  disable: function() {
     var uiw = this;

     if (uiw._values.disabled === false) {
        uiw._item$
           .attr('disabled','disabled');

        uiw._elements.$mlsButton
           .attr('disabled','disabled')
           .unbind('click', uiw._handleOpenClick);
     }

     uiw._values.disabled = true;
  },


  enable: function() {
     var uiw = this;

     if (uiw._values.disabled === true) {
       uiw._item$.removeAttr('disabled');
       uiw._elements.$mlsButton
          .removeAttr('disabled')
          .bind('click', {uiw: uiw}, uiw._handleOpenClick);

       uiw._values.disabled = false;
     }
  }
});

//# sourceMappingURL=jtl_item.js.map
