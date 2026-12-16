set define off
-- alter session set PLSQL_CCFLAGS='OOS_LOGGER:TRUE';
create or replace package body tk_jtl_plugin
is

/**
 * @module tk_jtl_plugin
 * Functionality to imaplement and item plugin for (Multi-Language Support) MLS
 */

--------------------------------------------------------------------------------
-- TYPES
/**
 * @type scope_name_t for logging
 */
subtype scope_name_t is varchar2(60);


-- CONSTANTS
/**
 * @constant gc_scope_prefix Standard logger package name
 */
gc_scope_prefix constant VARCHAR2(31) := lower($$PLSQL_UNIT) || '.';



procedure log(p_msg in varchar2, p_scope  in varchar2)
is
begin

  $IF $$OOS_LOGGER $THEN
  logger.log(p_msg, p_scope);
  $ELSE
  apex_debug.message(p_scope || ':' || substr(p_msg,1,3000));
  $END

end log;


procedure log_error(p_msg in varchar2, p_scope  in varchar2)
is
begin

  $IF $$LOGGER $THEN
  logger.log_error(p_msg, p_scope);
  $ELSE
  apex_debug.message(p_scope || ': ' || p_msg);
  $END

end log_error;



/**
 * Print a value inside a double-quoted attribute. It is escaped for an attribute whatever
 * the item's Escape Special Characters setting, and the CLOB form puts no length limit on
 * the escaped text (attribute escaping turns a space into six characters).
 */
procedure print_attribute_value(p_value in varchar2)
is
begin
  apex_util.prn(p_clob => apex_escape.html_attribute_clob(p_string => p_value), p_escape => false);
end print_attribute_value;


/**
 * Print a value as element text, such as a textarea's body. It is escaped for HTML text
 * whatever the item's Escape Special Characters setting, so stored text holding
 * </textarea> cannot end the field, and the CLOB form puts no length limit on it.
 */
procedure print_text_value(p_value in varchar2)
is
begin
  apex_util.prn(p_clob => apex_escape.html_clob(p_string => p_value), p_escape => false);
end print_text_value;



/**
 * given a JTL JSON structure find the display value for the language
 * When the JSON has no entry for the language, the first entry is displayed instead.
 * x_display_language is the language of the text returned: it differs from
 * p_for_language for that fallback, and is never the language the item writes to.
 *
 * @example
 *
 * @issue
 *
 * @author Jorge Rimblas
 * @created May 21, 2020
 * @param x_display_value the text to display
 * @param x_display_language the language of x_display_value
 * @return
 */
procedure set_display_value(
      p_jtl_value        in  gt_string
    , p_for_language     in  gt_string
    , x_display_value    out gt_string
    , x_display_language out gt_string
  )
is
  $IF $$OOS_LOGGER $THEN
  l_scope  logger_logs.scope%type := gc_scope_prefix || 'set_display_value';
  $ELSE
  l_scope scope_name_t := gc_scope_prefix || 'set_display_value';
  $END

  l_language          gt_string;
  l_display_value     gt_string;

  l_idx               number;
  l_count             number;
  l_kind              apex_json.t_kind;
  l_found             boolean := false;

begin
  log('BEGIN', l_scope);

  -- get the value for the language
  apex_json.parse(p_jtl_value);
  log('parsing: bytes=' || lengthb(p_jtl_value), l_scope);
  l_kind := apex_json.get_value_kind(p_path => '.');
  -- Only an array holds translations: GET_COUNT raises VALUE_ERROR on a scalar such as 123
  if l_kind = apex_json.c_array then
    l_count := apex_json.get_count(p_path => '.');
  end if;
  log('language count:' || l_count, l_scope);

  l_idx := 1;
  l_found := false;
  while not l_found and l_idx <= nvl(l_count,0) loop
    l_language := apex_json.get_varchar2(p_path => '[%d].l', p0 => l_idx);
    log('language: bytes=' || lengthb(l_language), l_scope);

    if l_language = p_for_language then
      l_display_value := apex_json.get_varchar2(p_path => '[%d].tl', p0 => l_idx);
      log('Translation: bytes=' || lengthb(l_display_value), l_scope);
      l_found := true;
    end if;
    l_idx := l_idx + 1;
    
  end loop;

  -- If we didn't find a language match, default to the first entry
  if not l_found and nvl(l_count, 0) > 0 then
    l_language := apex_json.get_varchar2(p_path => '[%d].l', p0 => 1);
    l_display_value := apex_json.get_varchar2(p_path => '[%d].tl', p0 => 1);
    apex_debug.message('Using the first language: bytes=%s', lengthb(l_language));
  end if;

  x_display_language := l_language;
  x_display_value := l_display_value;

  log('END', l_scope);

  exception
    when OTHERS then
      log_error('Unhandled Exception', l_scope);
      raise;
end set_display_value;




------------------------------------------------------------------------------
/**
 * Render the item as a hidden and display combo.
 * Original concept for using JSON columns to store language: Bruno Mailloux
 *
 * 
 * @issue
 *
 * @author Jorge Rimblas
 * @created September 19, 2016
 * @param p_item Standard plugin parameters
 * @return
 */
procedure render  (
    p_item     in apex_plugin.t_item
  , p_plugin   in apex_plugin.t_plugin
  , p_param    in apex_plugin.t_item_render_param
  , p_result   in out nocopy apex_plugin.t_item_render_result 
)
is
  $IF $$OOS_LOGGER $THEN
  l_scope  logger_logs.scope%type := gc_scope_prefix || 'render';
  $ELSE
  l_scope scope_name_t := gc_scope_prefix || 'render';
  $END

  c_name           constant varchar2(30) := apex_plugin.get_input_name_for_item;

  l_default_language        gt_string;
  l_display_language        gt_string;
  l_edit_languages          boolean := false;
  l_languages_list          gt_string;
  l_dialog_title            gt_string := p_item.plain_label;
  l_messages                gt_string;

  l_name              varchar2(255);
  l_display_value     gt_string;
  l_item_type         gt_string;

  l_onload_code       gt_string;

  l_crlf              char(2) := chr(13)||chr(10);
  -- The configured language stays the write target. Stream the first entry's
  -- language separately because even its escaped value alone can exceed 32K.
  procedure print_fallback_language
  is
  begin
    if l_display_language is not null and l_display_language <> l_default_language then
      sys.htp.prn(' data-fallback-lang="');
      print_attribute_value(l_display_language);
      sys.htp.prn('"');
    end if;
  end print_fallback_language;

begin
  log('START', l_scope);

  l_messages := p_plugin.attributes.get_varchar2('attribute_02'); -- for MLS messages
  l_languages_list := apex_plugin_util.get_plsql_function_result(p_plugin.attributes.get_varchar2('attribute_01')); -- Enabled Language List

  apex_debug.message('Default language: bytes=%s', lengthb(p_item.attributes.get_varchar2('attribute_01')));
  apex_debug.message('Edit languages: bytes=%s', lengthb(p_item.attributes.get_varchar2('attribute_02')));
  apex_debug.message('Item Type: bytes=%s', lengthb(p_item.attributes.get_varchar2('attribute_03')));

  -- API v3 no longer substitutes attribute values automatically
  l_default_language := coalesce(p_item.attributes.get_varchar2('attribute_01', p_do_substitutions => true)
                               , apex_util.get_session_lang);
  l_edit_languages := apex_plugin_util.get_plsql_func_result_boolean(p_item.attributes.get_varchar2('attribute_02'));
  l_item_type := coalesce(p_item.attributes.get_varchar2('attribute_03'), 'TEXT');
  -- l_ig_mode := (p_item.component_type_id = apex_component.c_comp_type_ig_column);

  if l_default_language is null then
    select application_primary_language
      into l_default_language
      from apex_applications
     where application_id = apex_application.get_application_id;
     log('fallback language: bytes=' || lengthb(l_default_language), l_scope);
  end if;


  log('l_languages_list: bytes=' || lengthb(l_languages_list), l_scope);
  log('l_default_language: bytes=' || lengthb(l_default_language), l_scope);

  if p_param.value is null or p_param.value_set_by_controller then
    l_display_value := null;
  else
    set_display_value(
        p_jtl_value          => p_param.value
      , p_for_language       => l_default_language
      , x_display_value      => l_display_value
      , x_display_language   => l_display_language
    );
  end if;

  -- If a page item saves state, we have to call the get_input_name_for_page_item
  -- to render the internal hidden p_arg_names field. It will also return the
  -- HTML field name which we have to use when we render the HTML input field.
  l_name := apex_plugin.get_input_name_for_page_item(p_is_multi_value=>false);

  apex_plugin_util.print_hidden_if_readonly (
       p_item_name           => p_item.name
     , p_value               => p_param.value
     , p_is_readonly         => p_param.is_readonly
     , p_is_printer_friendly => p_param.is_printer_friendly
  );

  if p_param.is_readonly or p_param.is_printer_friendly then 
    log('.. display only', l_scope); 

    apex_plugin_util.print_display_only(
        p_item_name        => p_item.name
      , p_display_value    => l_display_value
      , p_show_line_breaks => false
      , p_escape           => p_item.escape_output
      , p_attributes       => p_item.element_attributes
    );

    -- Tell APEX that this field is NOT navigable
    p_result.is_navigable := false;
  else

    -- now render the visible element
    if l_item_type = 'TEXT' then
      sys.htp.prn(
          '<input type="text"'
               || apex_plugin_util.get_element_attributes(p_item, c_name, 'jtlitem apex-item-text text_field')
               || 'size="' || apex_escape.html_attribute(p_string => to_char(p_item.element_width))||'" '
               || 'maxlength="'||apex_escape.html_attribute(p_string => to_char(p_item.element_max_length))||'" '
               || 'data-lang="' || apex_escape.html_attribute(p_string => l_default_language) || '" '
               || p_item.element_attributes
               || ' value="');
      print_attribute_value(l_display_value);
      sys.htp.prn('"');
      print_fallback_language;
      sys.htp.prn(' data-value="');
      print_attribute_value(p_param.value);
      sys.htp.prn('"/>');
    else
      -- Textareas don't use a value attribute, instead they contain their value 
      -- in between the tags. Therefore, make sure not to add any spaces or other
      -- characters that are not part of the value.
      sys.htp.prn(
          '<textarea '
               || apex_plugin_util.get_element_attributes(p_item, c_name, 'jtlitem apex-item-textarea textarea')
               || 'data-lang="' || apex_escape.html_attribute(p_string => l_default_language) || '" '
               || 'maxlength="'||apex_escape.html_attribute(p_string => to_char(p_item.element_max_length))||'" '
               || 'cols="' || apex_escape.html_attribute(p_string => to_char(p_item.element_width))||'" '
               || 'rows="' || apex_escape.html_attribute(p_string => to_char(p_item.element_height))||'" '
               || p_item.element_attributes);
      print_fallback_language;
      sys.htp.prn(' data-value="');
      print_attribute_value(p_param.value);
      sys.htp.prn('">');
      print_text_value(l_display_value);
      sys.htp.prn('</textarea>');
    end if;

    if l_edit_languages then
      sys.htp.p('<button type="button" class="jtlitem-modal-open a-Button">' || l_crlf
             || '  <span class="t-Icon fa fa-globe"></span>' || l_crlf
             || '</button>' || l_crlf
             );
    end if;

    apex_javascript.add_onload_code (
      p_code => '$(' || apex_escape.js_literal(p_string => '#' || p_item.name) || ').jtlItem({' || l_crlf
                      || apex_javascript.add_attribute('itemName', p_item.name, true, true) || l_crlf
                      || apex_javascript.add_attribute('lang', l_default_language, true, true) || l_crlf
                      || apex_javascript.add_attribute('lang_codes', l_languages_list, false, true) || l_crlf
                      || apex_javascript.add_attribute('messages', l_messages, false, true) || l_crlf
                      || apex_javascript.add_attribute('itemType', l_item_type, false, true) || l_crlf
                      || apex_javascript.add_attribute('dialogTitle', l_dialog_title, false, true) || l_crlf
                      || apex_javascript.add_attribute('controllerMode', p_param.value_set_by_controller, false, false) || l_crlf
             || '});'
            );
  end if; -- display_only section



  exception
    when OTHERS then
      apex_debug.error('Unhandled Exception');
      raise;
end render;



procedure metadata (
  p_item   in            apex_plugin.t_item,
  p_plugin in            apex_plugin.t_plugin,
  p_param  in            apex_plugin.t_item_meta_data_param,
  p_result in out nocopy apex_plugin.t_item_meta_data_result )
is
  $IF $$OOS_LOGGER $THEN
  l_scope  logger_logs.scope%type := gc_scope_prefix || 'metadata';
  $ELSE
  l_scope scope_name_t := gc_scope_prefix || 'render';
  $END
begin
  log('START', l_scope);

  -- apex_debug.message('p_item.value %s', p_param.value);
  p_result.escape_output := true;
end metadata;



/**
 * Perform validations on the submitted data:
 *  - Ensure the data is JSON format
 *  - Ensure the JSON format is of the expected form
 *
 *
 * @example
 * 
 * @issue
 *
 * @author Jorge Rimblas
 * @created October 7, 2016
 * @param
 * @return
 */
procedure validate (
    p_item   in            apex_plugin.t_item
  , p_plugin in            apex_plugin.t_plugin
  , p_param  in            apex_plugin.t_item_validation_param
  , p_result in out nocopy apex_plugin.t_item_validation_result
)
is
  $IF $$OOS_LOGGER $THEN
  l_scope  logger_logs.scope%type := gc_scope_prefix || 'validate';
  $ELSE
  l_scope scope_name_t := gc_scope_prefix || 'validate';
  $END

  l_default_language  gt_string;
  l_languages_list    gt_string;
  l_language          gt_string;
  l_display_value     gt_string;
  l_error_suffix      gt_string;
  l_error_language    gt_string;
  c_error_language_bytes constant pls_integer := 64;
  c_max_message_bytes constant pls_integer := 32767;

  l_idx               number;
  l_count             number;
  l_kind              apex_json.t_kind;
  l_found_empty       boolean := false;

begin

  apex_debug.message('BEGIN');

  l_default_language := coalesce(p_item.attributes.get_varchar2('attribute_01', p_do_substitutions => true)
                               , apex_util.get_session_lang);
  l_languages_list := apex_plugin_util.get_plsql_function_result(p_plugin.attributes.get_varchar2('attribute_01')); -- Enabled Language List

  apex_json.parse(p_param.value);
  apex_debug.message('parsing: bytes=%s', lengthb(p_param.value));
  l_kind := apex_json.get_value_kind(p_path => '.');
  -- Only an array has entries to count: GET_COUNT raises VALUE_ERROR on a scalar such as 123
  if l_kind = apex_json.c_array then
    l_count := apex_json.get_count(p_path => '.');
  end if;
  apex_debug.message('lagunages count: %s', l_count);

  -- The item is required, check the "tl" attributes to see if the value is present
  if p_item.is_required then
    apex_debug.message('p_item.is_required = true', l_count);
    l_found_empty := false;
    -- A required value is a non-empty array of translations: [], {}, null or a
    -- number holds none, so it is refused like an empty translation.
    if l_kind is null
       or l_kind <> apex_json.c_array
       or nvl(l_count, 0) = 0
    then
      l_found_empty := true;
    end if;
    l_idx := 1;
    -- loop through all the languages or until we find an empty one.
    while not l_found_empty and l_idx <= nvl(l_count,0) loop
      -- Read the language and its translation only when each is a string:
      -- GET_VARCHAR2 would turn 42 or true into text that looks filled in.
      l_language := null;
      l_display_value := null;
      if apex_json.get_value_kind(p_path => '[%d].l', p0 => l_idx) = apex_json.c_varchar2 then
        l_language := apex_json.get_varchar2(p_path => '[%d].l', p0 => l_idx);
      end if;
      -- A language code of only spaces names no language: refuse it like a missing one.
      if not regexp_like(l_language, '[^[:space:]]') then
        l_language := null;
      end if;
      if apex_json.get_value_kind(p_path => '[%d].tl', p0 => l_idx) = apex_json.c_varchar2 then
        l_display_value := apex_json.get_varchar2(p_path => '[%d].tl', p0 => l_idx);
      end if;

      apex_debug.message('language: bytes=%s', lengthb(l_language));

      if l_language is null
         or l_display_value is null
         or not regexp_like(l_display_value, '[^[:space:]]')
      then
        -- no language, or a translation that is missing, not a string or only spaces,
        -- so we will return a required value error
        l_found_empty := true;
        if l_language is null or l_language = l_default_language then
          apex_debug.message('The current language is null');
          l_error_suffix := '';
        else
          -- Hmmm, the language that is null is NOT the one displayed to the user
          -- add the language code as a prefix to the error.
          apex_debug.message('A different language is null');
          -- Limit only the error prefix, on whole characters, before HTML escaping.
          l_error_language := substrc(l_language, 1, c_error_language_bytes);
          while lengthb(l_error_language) > c_error_language_bytes loop
            l_error_language := substrc(l_error_language, 1, lengthc(l_error_language) - 1);
          end loop;
          l_error_suffix := '[' || apex_escape.html(p_string => l_error_language) || '] ';
        end if;
      end if;
      l_idx := l_idx + 1;
      
    end loop;

  end if;

  if l_found_empty then
    -- Define APEX.PAGE_ITEM_IS_REQUIRED in your language.
    p_result.message := wwv_flow_lang.system_message('APEX.PAGE_ITEM_IS_REQUIRED');
    -- if p_result.message = 'APEX.PAGE_ITEM_IS_REQUIRED' then
    --   -- message not defined yet
    --   p_result.message := apex_lang.message('#LABEL# must have some value.');
    -- end if;
    -- Keep the complete translated error if there is no room for the prefix.
    if lengthb(l_error_suffix) + lengthb(p_result.message) <= c_max_message_bytes then
      p_result.message := l_error_suffix || p_result.message;
    end if;
  else
    p_result.message := '';
  end if;

exception
  when apex_json.e_parse_error then
    -- Somehow we don't have valid JSON in our item.
    -- This is more critical for 11g where we don't have "is json" constraints
    p_result.message := 'The JSON structure for #LABEL# is invalid.';

end validate;





/**
 * Convert a `tab_lang_type` array to JSON format of the form:
 * ```json
 *  [
 *   {"l":"en","tl":"Name"},
 *   {"l":"fr","tl":"Nom - Français"},
 *   {"l":"es","tl":"Nombre - Español"}
 *  ]
 * ```
 *
 *
 * @example
 * 
 * @issue
 *
 * @author Jorge Rimblas
 * @created October 10, 2016
 * @param p_tab tab_lang_type
 * @return clob JSON object
 */
function output_lang_tab(p_tab in out nocopy tab_lang_type)
  return clob
is
  $IF $$OOS_LOGGER $THEN
  l_scope  logger_logs.scope%type := gc_scope_prefix || 'output_lang_tab';
  l_params logger.tab_param;
  $END

  l_output clob;
begin
  $IF $$OOS_LOGGER $THEN
  -- logger.append_param(l_params, 'p_param1', p_param1);
  logger.log('START', l_scope, null, l_params);
  $END
  
  apex_json.initialize_clob_output;
  apex_json.open_array;   -- [
  for i in 1 .. p_tab.count loop
    apex_json.open_object;   -- {
    apex_json.write('l',  p_tab(i).code, true); -- "l":  "lang_code"
    apex_json.write('tl', p_tab(i).tl, true);   -- "tl": "translation"
    apex_json.close_object;   -- }
  end loop;
  apex_json.close_array;  -- ]
  
  l_output := apex_json.get_clob_output;
  apex_json.free_output;  

  return l_output;
  
  -- exception
  --   when OTHERS then
  --     logger.log_error('Unhandled Exception', l_scope, null, l_params);
  --     raise;
end output_lang_tab;





/**
 * Given a JSON string (p_value) return the value of the language defined by code (p_l)
 *
 *
 * @example
 * tk_jtl_plugin.get_tl_value(:P3_NAME_JTL, :SESSION_LANG) is not null
 *
 * @issue
 *
 * @author Jorge Rimblas
 * @created October 11, 2016
 * @param p_value JSON MLS structure
 * @param p_l language code (ie. 'es', 'fr', ...)
 * @return New value as varchar2
 */
function get_tl_value(
    p_value in varchar2
  , p_l     in lang_code default apex_application.g_flow_language
)
return varchar2
is
  $IF $$OOS_LOGGER $THEN
  l_scope  logger_logs.scope%type := gc_scope_prefix || 'get_tl_value';
  l_params logger.tab_param;
  $END

  j        apex_json.t_values;
  l_paths  apex_t_varchar2;
  l_count  number;

  l_code   lang_code;

  l_output gt_string;
begin
  $IF $$OOS_LOGGER $THEN
  -- logger.append_param(l_params, 'p_param1', p_param1);
  logger.log('START', l_scope, null, l_params);
  $END

  apex_json.parse(j, p_value);
  l_count := apex_json.get_count(p_path=>'.',p_values=>j);

  -- loop for all languages and remove the p_l language
  for i in 1 .. l_count loop
    l_code := apex_json.get_varchar2(p_path=>'[%d].l', p0=> i, p_values=>j);
    if l_code = p_l then
      l_output := apex_json.get_varchar2(p_path=>'[%d].tl',p0=> i, p_values=>j);
      exit;
    end if;
  end loop;

  return l_output;
  
exception
  when OTHERS then
    $IF $$OOS_LOGGER $THEN
    logger.log_error('Unhandled Exception', l_scope, null, l_params);
    $END
    raise;
end get_tl_value;





/**
 * Given a JSON string (p_value) update the corresponding language code (p_l)
 * with a new translation (p_tl)
 *
 *
 * @example
 * update px_projects
 *    set name_jtl = tk_jtl_plugin.set_tl(name_jtl, 'en', 'New value')
 * where id = 21;
 * 
 * @issue No error is returned if the p_l value doesn't exist
 *
 * @author Jorge Rimblas
 * @created October 10, 2016
 * @param p_value JSON MLS structure
 * @param p_l language code (ie. 'es', 'fr', ...)
 * @param p_tl New translated value
 * @return New JSON MSL value
 */
function set_tl(
    p_value in varchar2
  , p_l     in lang_code default apex_application.g_flow_language
  , p_tl    in varchar2
)
return varchar2
is
  $IF $$OOS_LOGGER $THEN
  l_scope  logger_logs.scope%type := gc_scope_prefix || 'set_tl';
  l_params logger.tab_param;
  $END

  j        apex_json.t_values;
  l_paths  apex_t_varchar2;
  l_count  number;

  l_tab    tab_lang_type := tab_lang_type();

  l_output clob;
begin
  $IF $$OOS_LOGGER $THEN
  -- logger.append_param(l_params, 'p_param1', p_param1);
  logger.log('START', l_scope, null, l_params);
  $END

  if p_value is null then
    raise_application_error(-20001, 'Cannot set a language on an empty JSON string.');
  end if;

  apex_json.parse(j, p_value);
  l_count := apex_json.get_count(p_path=>'.',p_values=>j);

  -- loop for all languages. When we find the p_l language replace it with p_tl
  for i in 1 .. l_count loop
    l_tab.extend;
    l_tab(i).code  := apex_json.get_varchar2(p_path=>'[%d].l', p0=> i, p_values=>j);
    if l_tab(i).code = p_l then
      l_tab(i).tl := p_tl;
    else
      l_tab(i).tl := apex_json.get_varchar2(p_path=>'[%d].tl',p0=> i, p_values=>j);
    end if;
  end loop;

  l_output := output_lang_tab(l_tab);
  return l_output;
  
exception
  when OTHERS then
    $IF $$OOS_LOGGER $THEN
    logger.log_error('Unhandled Exception', l_scope, null, l_params);
    $END
    raise;
end set_tl;





/**
 * Given a JSON string (p_value) add a new language as defined by code (p_l)
 * and translation (p_tl) at the end of the JSON MLS structure
 *
 *
 * @example
 * update px_projects
 *    set name_jtl = tk_jtl_plugin.add_tl(name_jtl, 'en', 'New value')
 * where id = 21;
 * 
 * @issue
 *
 * @author Jorge Rimblas
 * @created October 10, 2016
 * @param p_value JSON MLS structure
 * @param p_l language code (ie. 'es', 'fr', ...)
 * @param p_tl New translated value
 * @return New JSON MSL value
 */
function add_tl(
    p_value in varchar2
  , p_l     in lang_code default apex_application.g_flow_language
  , p_tl    in varchar2
)
return varchar2
is
  $IF $$OOS_LOGGER $THEN
  l_scope  logger_logs.scope%type := gc_scope_prefix || 'add_tl';
  l_params logger.tab_param;
  $END

  j        apex_json.t_values;
  l_paths  apex_t_varchar2;
  l_count  number;

  l_tab    tab_lang_type := tab_lang_type();

  l_output clob;
begin
  $IF $$OOS_LOGGER $THEN
  -- logger.append_param(l_params, 'p_param1', p_param1);
  logger.log('START', l_scope, null, l_params);
  $END

  if p_value is not null then
    apex_json.parse(j, p_value);
    l_count := apex_json.get_count(p_path=>'.',p_values=>j);

    -- loop for all languages. 
    for i in 1 .. l_count loop
      l_tab.extend;
      l_tab(i).code := apex_json.get_varchar2(p_path=>'[%d].l', p0=> i, p_values=>j);
      l_tab(i).tl := apex_json.get_varchar2(p_path=>'[%d].tl',p0=> i, p_values=>j);
      if l_tab(i).code = p_l then
        raise_application_error(-20000, 'Language [' || p_l || '] already exists.');
      end if;
    end loop;
  end if;

  -- Add the new language
  l_tab.extend;
  l_tab(l_tab.last).code := p_l;
  l_tab(l_tab.last).tl := p_tl;

  l_output := output_lang_tab(l_tab);
  return l_output;
  
exception
  when OTHERS then
    $IF $$OOS_LOGGER $THEN
    logger.log_error('Unhandled Exception', l_scope, null, l_params);
    $END
    raise;
end add_tl;





/**
 * Given a JSON MLS string (p_value) remove a language as defined by code (p_l)
 *
 *
 * @example
 * update px_projects
 *    set name_jtl = tk_jtl_plugin.remove_tl(name_jtl, 'en', 'New value')
 * where id = 21;
 * 
 * @issue
 *
 * @author Jorge Rimblas
 * @created October 10, 2016
 * @param p_value JSON MLS structure
 * @param p_l language code (ie. 'es', 'fr', ...)
 * @return New JSON MSL value
 */
function remove_tl(
    p_value in varchar2
  , p_l     in lang_code default apex_application.g_flow_language
)
return varchar2
is
  $IF $$OOS_LOGGER $THEN
  l_scope  logger_logs.scope%type := gc_scope_prefix || 'remove_tl';
  l_params logger.tab_param;
  $END

  j        apex_json.t_values;
  l_paths  apex_t_varchar2;
  l_count  number;

  l_tab    tab_lang_type := tab_lang_type();
  l_code   lang_code;

  l_output clob;
begin
  $IF $$OOS_LOGGER $THEN
  -- logger.append_param(l_params, 'p_param1', p_param1);
  logger.log('START', l_scope, null, l_params);
  $END

  apex_json.parse(j, p_value);
  l_count := apex_json.get_count(p_path=>'.',p_values=>j);

  -- loop for all languages and remove the p_l language
  for i in 1 .. l_count loop
    l_code := apex_json.get_varchar2(p_path=>'[%d].l', p0=> i, p_values=>j);
    if l_code = p_l then
      -- found it, do nothing so it gets removed
      null;
    else
      l_tab.extend;
      l_tab(l_tab.last).code := l_code;
      l_tab(l_tab.last).tl := apex_json.get_varchar2(p_path=>'[%d].tl',p0=> i, p_values=>j);
    end if;
  end loop;

  l_output := output_lang_tab(l_tab);
  return l_output;
  
exception
  when OTHERS then
    $IF $$OOS_LOGGER $THEN
    logger.log_error('Unhandled Exception', l_scope, null, l_params);
    $END
    raise;
end remove_tl;




end tk_jtl_plugin;
/

