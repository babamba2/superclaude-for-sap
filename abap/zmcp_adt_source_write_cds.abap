FUNCTION zmcp_adt_source_write_cds
  IMPORTING
    VALUE(iv_params) TYPE string
  EXPORTING
    VALUE(ev_subrc) TYPE i
    VALUE(ev_message) TYPE string
    VALUE(ev_result) TYPE string.

* ZMCP_ADT_SOURCE_WRITE_CDS - create / change / activate CDS and RAP
* sources for the OData source backend (EXPERIMENTAL, S/4HANA only).
* Reached through ZMCP_ADT_SOURCE action WRITE_CDS.
* Types: DDLS, DDLX, BDEF, SRVD, and SRVB (OData service binding: read,
* create, activate, publish / unpublish; no change).
* ops: READ      newest saved source (own inactive version, else active)
*      CREATE    new object as inactive version, source optional
*      SAVE      new source as inactive version
*      ACTIVATE  list of objects, one by one in the given order
*      PUBLISH / UNPUBLISH  local endpoint of an OData V4 binding only, by
*                the same class the ADT tools call. SAP records nothing on a
*                request there (no dialog) and refuses client category C.
*                published = the state read after the action.
* READ answers the source in data (SRVB: the binding as JSON).
* Writes go through CL_WB_OBJECT_OPERATOR (the API behind the ADT tools):
* it records the object on the request without a dialog and commits.
* Lock: SAVE holds the operator's own enqueue (mode X) around the checks
* and the write and calls the operator with handle_lock = false (an X lock
* does not let the same owner take it twice). CREATE and ACTIVATE have no
* such switch: there the operator locks itself, after our checks. Safety: Z / Y only, never a production or locked client,
* S_DEVELOP, transport outside $ packages, refused on another user's
* inactive version or when the caller's base (SHA-256) no longer matches.
* ev_subrc: 0 ok, 4 not found, 8 refused or error. Development only.

  TYPES: BEGIN OF ty_obj,
           type TYPE string,
           name TYPE string,
         END OF ty_obj.
  TYPES: BEGIN OF ty_msg,
           type TYPE string,
           text TYPE string,
           line TYPE i,
         END OF ty_msg.
  TYPES: BEGIN OF ty_target,
           type     TYPE tadir-object,
           name     TYPE tadir-obj_name,
           devclass TYPE tadir-devclass,
         END OF ty_target.
  DATA: BEGIN OF ls_in,
          op                  TYPE string,
          type                TYPE string,
          name                TYPE string,
          source              TYPE string,
          base_hash           TYPE string,
          transport           TYPE string,
          package             TYPE string,
          description         TYPE string,
          implementation_type TYPE string,
          objects             TYPE STANDARD TABLE OF ty_obj WITH DEFAULT KEY,
          version             TYPE string,
          service_definition  TYPE string,
          service_name        TYPE string,
          service_version     TYPE string,
          binding_version     TYPE string,
          category            TYPE string,
        END OF ls_in.
  DATA: BEGIN OF ls_out,
          saved     TYPE abap_bool,
          activated TYPE abap_bool,
          recorded  TYPE abap_bool,
          local     TYPE abap_bool,
          checked   TYPE abap_bool,
          korrnum   TYPE string,
          hash      TYPE string,
          data      TYPE string,
          version   TYPE string,
          published TYPE abap_bool,
          changed   TYPE abap_bool,
          errors    TYPE STANDARD TABLE OF ty_msg WITH DEFAULT KEY,
          warnings  TYPE STANDARD TABLE OF ty_msg WITH DEFAULT KEY,
          objects   TYPE STANDARD TABLE OF ty_obj WITH DEFAULT KEY,
        END OF ls_out.
  DATA: ls_srvb    TYPE cl_srvb_object_data=>ty_object_data,
        ls_service TYPE cl_srvb_object_data=>ty_service,
        ls_content TYPE cl_srvb_object_data=>ty_service_content,
        lv_srvd    TYPE tadir-obj_name,
        lv_locked TYPE abap_bool,
        lv_publish TYPE abap_bool,
        lv_group   TYPE /iwfnd/v4_med_group_id,
        ls_binding TYPE if_srvb_binding_type=>ty_binding_type_details,
        lo_odatav4 TYPE REF TO cl_odatav4_binding_type_impl,
        lv_lock_type TYPE tadir-object,
*       lock arguments typed as the enqueue modules declare them
        ls_dict    TYPE rsdeo,
        ls_wbs     TYPE wbs_enqueue_stru,
        lv_enqmode TYPE enqmode VALUE 'X',
        ls_obj    TYPE ty_obj,
        ls_msg    TYPE ty_msg,
        ls_target TYPE ty_target,
        lt_target TYPE STANDARD TABLE OF ty_target WITH DEFAULT KEY,
        ls_t000   TYPE t000,
        ls_wbtype TYPE wbobjtype,
        lv_key    TYPE seu_objkey,
        lv_op     TYPE string,
        lv_actvt  TYPE c LENGTH 2,
        lv_uname  TYPE sy-uname,
        lv_own    TYPE abap_bool,
        lv_class  TYPE seoclsname,
        lv_devc   TYPE tdevc-devclass,
        lv_tr     TYPE trkorr,
        lv_ver    TYPE r3state,
        lv_source TYPE string,
        lv_new    TYPE string,
        lv_line   TYPE string,
        lv_hash   TYPE string,
        lv_join   TYPE string,
        lv_idx    TYPE i,
        lt_lines  TYPE STANDARD TABLE OF string WITH DEFAULT KEY,
        lt_errors TYPE swbme_error_tab,
        lo_op     TYPE REF TO if_wb_object_operator,
        lo_data   TYPE REF TO if_wb_object_data_model,
        lo_log    TYPE REF TO cl_wb_checklist,
        lr_meta   TYPE REF TO data,
        lr_line   TYPE REF TO data,
        lx_root   TYPE REF TO cx_root.
  FIELD-SYMBOLS: <ls_error> TYPE any,
                 <lv_any>   TYPE any,
                 <ls_meta>  TYPE any,
                 <ls_templ> TYPE any,
                 <lt_prop>  TYPE ANY TABLE,
                 <ls_prop>  TYPE any,
                 <lt_text>  TYPE ANY TABLE,
                 <lv_text>  TYPE any.

* messages of a WB checklist (lo_log) into ls_out, for ls_target
  DEFINE collect_log.
    IF lo_log IS BOUND.
      CLEAR lt_errors.
      lo_log->get_error_messages( IMPORTING p_error_tab = lt_errors ).
      LOOP AT lt_errors ASSIGNING <ls_error>.
        CLEAR ls_msg.
        ASSIGN COMPONENT 'MTYPE' OF STRUCTURE <ls_error> TO <lv_any>.
        IF sy-subrc = 0.
          ls_msg-type = <lv_any>.
        ENDIF.
        ASSIGN COMPONENT 'MTEXT' OF STRUCTURE <ls_error> TO <lv_any>.
        IF sy-subrc = 0.
          IF cl_abap_typedescr=>describe_by_data( <lv_any> )->kind
             = cl_abap_typedescr=>kind_table.
            ASSIGN <lv_any> TO <lt_text>.
            LOOP AT <lt_text> ASSIGNING <lv_text>.
              ls_msg-text = |{ ls_msg-text } { <lv_text> }|.
            ENDLOOP.
          ELSE.
            ls_msg-text = <lv_any>.
          ENDIF.
        ENDIF.
        ls_msg-text = |{ ls_target-name }: { condense( ls_msg-text ) }|.
        IF ls_msg-type CA 'EAX'.
          APPEND ls_msg TO ls_out-errors.
        ELSE.
          APPEND ls_msg TO ls_out-warnings.
        ENDIF.
      ENDLOOP.
    ENDIF.
  END-OF-DEFINITION.

  CLEAR: ev_subrc, ev_message, ev_result.
  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_in ).
  lv_op = to_upper( ls_in-op ).
  TRANSLATE: ls_in-type TO UPPER CASE, ls_in-name TO UPPER CASE,
             ls_in-transport TO UPPER CASE, ls_in-package TO UPPER CASE,
             ls_in-service_definition TO UPPER CASE,
             ls_in-service_name TO UPPER CASE,
             ls_in-binding_version TO UPPER CASE, ls_in-version TO UPPER CASE.

  TRY.
      DO 1 TIMES.

*       ---------------- which objects, read or write ------------------
        CASE lv_op.
          WHEN 'READ' OR 'CREATE' OR 'SAVE' OR 'PUBLISH' OR 'UNPUBLISH'.
            CLEAR ls_in-objects.
            ls_obj-type = ls_in-type.
            ls_obj-name = ls_in-name.
            APPEND ls_obj TO ls_in-objects.
          WHEN 'ACTIVATE'.
          WHEN OTHERS.
            ev_subrc = 8.
            ev_message = |Unknown write op: { ls_in-op }|.
            EXIT.
        ENDCASE.
        IF ls_in-objects IS INITIAL.
          ev_subrc = 8.
          ev_message = 'No object given'.
          EXIT.
        ENDIF.

        CASE lv_op.
          WHEN 'READ'.
            lv_actvt = '03'.
          WHEN 'CREATE'.
            lv_actvt = '01'.
          WHEN OTHERS.
            lv_actvt = '02'.
        ENDCASE.
        IF lv_op <> 'READ'.
          SELECT SINGLE * FROM t000 INTO ls_t000 WHERE mandt = sy-mandt.
          IF sy-subrc <> 0 OR ls_t000-cccategory = 'P' OR ls_t000-cccoractiv = '2'
             OR ls_t000-ccnocliind = '2' OR ls_t000-ccnocliind = '3'.
            ev_subrc = 8.
            ev_message = 'Writes are refused: production or locked client (SCC4)'.
            EXIT.
          ENDIF.
        ENDIF.

*       ---------------- resolve and authorize every object ------------
        LOOP AT ls_in-objects INTO ls_obj.
          CLEAR ls_target.
          TRANSLATE: ls_obj-type TO UPPER CASE, ls_obj-name TO UPPER CASE.
          IF ( ls_obj-type <> 'DDLS' AND ls_obj-type <> 'DDLX'
             AND ls_obj-type <> 'BDEF' AND ls_obj-type <> 'SRVD'
             AND ls_obj-type <> 'SRVB' )
             OR ( ls_obj-type = 'SRVB' AND lv_op = 'SAVE' )
             OR ( ls_obj-type <> 'SRVB'
                  AND ( lv_op = 'PUBLISH' OR lv_op = 'UNPUBLISH' ) ).
            ev_subrc = 8.
            ev_message = |Unsupported type { ls_obj-type } for { lv_op } (DDLS, DDLX, BDEF, SRVD; SRVB: read, create, activate, publish)|.
            EXIT.
          ENDIF.
          IF ls_obj-name IS INITIAL OR strlen( ls_obj-name ) > 40
             OR NOT ls_obj-name CO 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_'
             OR NOT ( ls_obj-name(1) = 'Z' OR ls_obj-name(1) = 'Y' ).
            ev_subrc = 8.
            ev_message = |Only Z / Y objects may be accessed, not '{ ls_obj-name }'|.
            EXIT.
          ENDIF.
          ls_target-type = ls_obj-type.
          ls_target-name = ls_obj-name.
          SELECT SINGLE devclass FROM tadir INTO ls_target-devclass
            WHERE pgmid = 'R3TR' AND object = ls_target-type
              AND obj_name = ls_target-name AND delflag = ' '.
          IF lv_op = 'CREATE'.
            IF sy-subrc = 0.
              ev_subrc = 8.
              ev_message = |{ ls_obj-type } { ls_obj-name } already exists. Nothing changed|.
              EXIT.
            ENDIF.
            lv_devc = ls_in-package.
            SELECT SINGLE devclass FROM tdevc INTO lv_devc WHERE devclass = lv_devc.
            IF sy-subrc <> 0 OR NOT ( lv_devc(1) = 'Z' OR lv_devc(1) = 'Y' OR lv_devc(1) = '$' ).
              ev_subrc = 8.
              ev_message = |Package '{ ls_in-package }' does not exist or is not a Z / Y / $ package|.
              EXIT.
            ENDIF.
            ls_target-devclass = lv_devc.
          ELSEIF sy-subrc <> 0 OR ls_target-devclass IS INITIAL.
            ev_subrc = 4.
            ev_message = |{ ls_obj-type } { ls_obj-name } not found|.
            EXIT.
          ENDIF.
          AUTHORITY-CHECK OBJECT 'S_DEVELOP'
            ID 'DEVCLASS' FIELD ls_target-devclass
            ID 'OBJTYPE' FIELD ls_target-type
            ID 'OBJNAME' FIELD ls_target-name
            ID 'P_GROUP' DUMMY
            ID 'ACTVT' FIELD lv_actvt.
          IF sy-subrc <> 0.
            ev_subrc = 8.
            ev_message = |No authorization (S_DEVELOP { lv_actvt }) for { ls_obj-name }|.
            EXIT.
          ENDIF.
          APPEND ls_target TO lt_target.
        ENDLOOP.
        IF ev_subrc <> 0.
          EXIT.
        ENDIF.

*       ---------------- lock (SAVE) ----------------------------------
        IF lv_op = 'SAVE'.
          READ TABLE lt_target INTO ls_target INDEX 1.
          lv_lock_type = ls_target-type.
          ls_dict-objtype = ls_target-type.
          ls_dict-objname = ls_target-name.
          ls_wbs-objtype = ls_target-type.
          ls_wbs-objname = ls_target-name.
*         same lock object and mode as the persistence of the type
          IF lv_lock_type = 'DDLS'.
            CALL FUNCTION 'ENQUEUE_ESDICT'
              EXPORTING
                mode_rsdeo     = lv_enqmode
                objtype        = ls_dict-objtype
                objname        = ls_dict-objname
                _scope         = '1'
              EXCEPTIONS
                foreign_lock   = 1
                system_failure = 2
                OTHERS         = 3.
          ELSE.
            CALL FUNCTION 'ENQUEUE_ESWB_EO'
              EXPORTING
                mode_wbs_enqueue_stru = lv_enqmode
                objtype               = ls_wbs-objtype
                objname               = ls_wbs-objname
                _scope                = '1'
              EXCEPTIONS
                foreign_lock          = 1
                system_failure        = 2
                OTHERS                = 3.
          ENDIF.
          IF sy-subrc <> 0.
            ev_subrc = 8.
            ev_message = |{ ls_target-name } is locked by { sy-msgv1 } (or the lock failed). Nothing changed|.
            EXIT.
          ENDIF.
          lv_locked = abap_true.
        ENDIF.

*       ------------ another user's inactive version ----------------
        IF lv_op <> 'READ'.
          LOOP AT lt_target INTO ls_target.
            SELECT SINGLE uname FROM dwinactiv INTO lv_uname
              WHERE object = ls_target-type AND obj_name = ls_target-name
                AND uname <> sy-uname.
            IF sy-subrc = 0.
              ev_subrc = 8.
              ev_message = |{ ls_target-name }: { lv_uname } has an inactive version. Nothing changed|.
              EXIT.
            ENDIF.
          ENDLOOP.
          IF ev_subrc <> 0.
            EXIT.
          ENDIF.
        ENDIF.

*       transport (outside $ packages)
        READ TABLE lt_target INTO ls_target INDEX 1.
        IF lv_op = 'CREATE' OR lv_op = 'SAVE'.
          IF ls_target-devclass(1) = '$'.
            ls_out-local = abap_true.
          ELSEIF ls_in-transport IS INITIAL.
            ev_subrc = 8.
            ev_message = |{ ls_target-name } is in package { ls_target-devclass }: transport request required. Nothing changed|.
            EXIT.
          ELSE.
            lv_tr = ls_in-transport.
          ENDIF.
        ENDIF.

        IF lv_op = 'ACTIVATE'.
          LOOP AT lt_target INTO ls_target.
            IF ls_target-devclass(1) <> '$' AND ls_in-transport IS INITIAL.
              ev_subrc = 8.
              ev_message = |{ ls_target-name } is in package { ls_target-devclass }: transport request required. Nothing changed|.
              EXIT.
            ENDIF.
          ENDLOOP.
          IF ev_subrc <> 0.
            EXIT.
          ENDIF.
        ENDIF.

        IF ls_in-source IS NOT INITIAL.
          lv_new = ls_in-source.
          REPLACE ALL OCCURRENCES OF cl_abap_char_utilities=>cr_lf
            IN lv_new WITH cl_abap_char_utilities=>newline.
        ENDIF.

        CASE lv_op.
*         =============================================================
          WHEN 'READ' OR 'SAVE'.
            ls_wbtype-objtype_tr = ls_target-type.
            CASE ls_target-type.
              WHEN 'DDLS'.
                ls_wbtype-subtype_wb = 'DF'.
              WHEN 'DDLX'.
                ls_wbtype-subtype_wb = 'EX'.
              WHEN 'BDEF'.
                ls_wbtype-subtype_wb = 'BDO'.
              WHEN 'SRVD'.
                ls_wbtype-subtype_wb = 'SRV'.
              WHEN 'SRVB'.
                ls_wbtype-subtype_wb = 'SVB'.
            ENDCASE.
            lv_key = ls_target-name.
            lo_op = cl_wb_object_operator_factory=>create_object_operator(
              object_type       = ls_wbtype
              object_key        = lv_key
              transport_request = lv_tr ).

*           the saved version: own inactive when there is one, else active
            SELECT SINGLE uname FROM dwinactiv INTO lv_uname
              WHERE object = ls_target-type AND obj_name = ls_target-name
                AND uname = sy-uname.
            IF sy-subrc = 0 AND NOT ( lv_op = 'READ' AND ls_in-version = 'A' ).
              lv_ver = 'I'.
              ls_out-version = 'I'.
            ELSE.
              lv_ver = 'A'.
              ls_out-version = 'A'.
            ENDIF.
            lo_op->read(
              EXPORTING version = lv_ver
              IMPORTING eo_object_data = lo_data ).
            IF lo_data IS NOT BOUND.
              ev_subrc = 4.
              ev_message = |{ ls_target-name } has no source|.
              EXIT.
            ENDIF.
            IF ls_target-type = 'SRVB'.
*             a binding has no source: answer its properties as JSON
              lo_data->get_selected_data(
                EXPORTING p_data_selection = if_wb_object_data_selection_co=>c_all_data
                IMPORTING p_data           = ls_srvb ).
              ls_out-data = /ui2/cl_json=>serialize(
                data = ls_srvb pretty_name = /ui2/cl_json=>pretty_mode-low_case ).
              EXIT.
            ENDIF.
            lo_data->get_content( IMPORTING p_data = lv_source ).
            REPLACE ALL OCCURRENCES OF cl_abap_char_utilities=>cr_lf
              IN lv_source WITH cl_abap_char_utilities=>newline.

*           base hash (same normalisation as the MCP server)
            SPLIT lv_source AT cl_abap_char_utilities=>newline INTO TABLE lt_lines.
            LOOP AT lt_lines INTO lv_line.
              lv_idx = sy-tabix.
              REPLACE REGEX `\s+$` IN lv_line WITH ``.
              MODIFY lt_lines FROM lv_line INDEX lv_idx.
            ENDLOOP.
            DO.
              lv_idx = lines( lt_lines ).
              IF lv_idx = 0.
                EXIT.
              ENDIF.
              READ TABLE lt_lines INTO lv_line INDEX lv_idx.
              IF lv_line IS NOT INITIAL.
                EXIT.
              ENDIF.
              DELETE lt_lines INDEX lv_idx.
            ENDDO.
            CONCATENATE LINES OF lt_lines INTO lv_join
              SEPARATED BY cl_abap_char_utilities=>newline.
            cl_abap_message_digest=>calculate_hash_for_char(
              EXPORTING if_algorithm  = `SHA256`
                        if_data       = lv_join
              IMPORTING ef_hashstring = lv_hash ).

            IF lv_op = 'READ'.
              ls_out-hash = lv_hash.
              ls_out-data = lv_source.
              EXIT.
            ENDIF.

            IF lv_new IS INITIAL.
              ev_subrc = 8.
              ev_message = 'SAVE: source is empty. Nothing changed'.
              EXIT.
            ENDIF.
            IF ls_in-base_hash IS INITIAL
               OR to_upper( lv_hash ) <> to_upper( ls_in-base_hash ).
              ev_subrc = 8.
              ev_message = |{ ls_target-name } changed since it was read. Read it again. Nothing changed|.
              EXIT.
            ENDIF.

*           content only; the operator locks, records and commits
            lo_data->set_content( lv_new ).
            lo_op->update(
              io_object_data    = lo_data
              data_selection    = if_wb_object_data_selection_co=>c_data_content
              version           = 'I'
              transport_request = lv_tr
              handle_lock       = abap_false ).
            ls_out-saved = abap_true.
            IF lv_tr IS NOT INITIAL.
              ls_out-recorded = abap_true.
              ls_out-korrnum = lv_tr.
            ENDIF.

*         =============================================================
          WHEN 'CREATE'.
            ls_wbtype-objtype_tr = ls_target-type.
            CASE ls_target-type.
              WHEN 'DDLS'.
                ls_wbtype-subtype_wb = 'DF'.
                lv_class = 'CL_DDIC_WB_DDLS_OBJECT_DATA'.
              WHEN 'DDLX'.
                ls_wbtype-subtype_wb = 'EX'.
                lv_class = 'CL_DDLX_WB_OBJECT_DATA'.
              WHEN 'BDEF'.
                ls_wbtype-subtype_wb = 'BDO'.
                lv_class = 'CL_BLUE_SOURCE_OBJECT_DATA'.
              WHEN 'SRVD'.
                ls_wbtype-subtype_wb = 'SRV'.
                lv_class = 'CL_SRVD_WB_OBJECT_DATA'.
              WHEN 'SRVB'.
                ls_wbtype-subtype_wb = 'SVB'.
                lv_class = 'CL_SRVB_OBJECT_DATA'.
            ENDCASE.
            lv_key = ls_target-name.
            CREATE OBJECT lo_data TYPE (lv_class).
            lo_data->set_object_name( lv_key ).
            IF ls_in-description IS INITIAL.
              lo_data->set_description( |{ ls_target-name }| ).
            ELSE.
              lo_data->set_description( ls_in-description ).
            ENDIF.
            lo_data->set_package( ls_target-devclass ).

*           properties the persistence needs for a new object
            IF ls_target-type = 'SRVB'.
*             checked on the strings, before any assignment can cut them
              IF ls_in-service_definition IS NOT INITIAL
                 AND ( strlen( ls_in-service_definition ) > 40
                 OR NOT ls_in-service_definition CO 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_'
                 OR ( ls_in-service_definition(1) <> 'Z' AND ls_in-service_definition(1) <> 'Y' ) ).
                ev_subrc = 8.
                ev_message = 'service_definition must be a Z/Y name of at most 40 characters. Nothing changed'.
                EXIT.
              ENDIF.
              IF ls_in-service_name IS NOT INITIAL
                 AND ( strlen( ls_in-service_name ) > 40
                 OR NOT ls_in-service_name CO 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_'
                 OR ( ls_in-service_name(1) <> 'Z' AND ls_in-service_name(1) <> 'Y' ) ).
                ev_subrc = 8.
                ev_message = 'service_name must be a Z/Y name of at most 40 characters. Nothing changed'.
                EXIT.
              ENDIF.
              lv_srvd = ls_in-service_definition.
              SELECT SINGLE obj_name FROM tadir INTO lv_srvd
                WHERE pgmid = 'R3TR' AND object = 'SRVD'
                  AND obj_name = lv_srvd AND delflag = ' '.
              IF sy-subrc <> 0 OR ls_in-service_definition IS INITIAL.
                ev_subrc = 4.
                ev_message = |Service definition '{ ls_in-service_definition }' not found. Nothing changed|.
                EXIT.
              ENDIF.
              IF ( ls_in-binding_version <> 'V2' AND ls_in-binding_version <> 'V4' )
                 OR ( ls_in-category <> '0' AND ls_in-category <> '1' )
                 OR lv_new IS NOT INITIAL.
                ev_subrc = 8.
                ev_message = 'SRVB: binding_version V2 / V4, category 0 (UI) / 1 (web API), no source. Nothing changed'.
                EXIT.
              ENDIF.
              lo_data->get_selected_data(
                EXPORTING p_data_selection = if_wb_object_data_selection_co=>c_all_data
                IMPORTING p_data           = ls_srvb ).
              ls_srvb-metadata-language = sy-langu.
              ls_srvb-content-bind_type_impl-name = ls_target-name.
              ls_srvb-content-bind_type = 'ODATA'.
              ls_srvb-content-bind_type_version = ls_in-binding_version.
              ls_srvb-content-bind_type_category = ls_in-category.
              ls_content-service_version = ls_in-service_version.
              IF ls_content-service_version IS INITIAL.
                ls_content-service_version = '0001'.
              ENDIF.
              ls_content-service_minor_version = '0'.
              ls_content-service_patch_version = '0'.
              ls_content-srvd_ref-name = lv_srvd.
              ls_service-service_name = ls_in-service_name.
              IF ls_service-service_name IS INITIAL.
                ls_service-service_name = ls_target-name.
              ENDIF.
              APPEND ls_content TO ls_service-service_content.
              CLEAR ls_srvb-content-services.
              APPEND ls_service TO ls_srvb-content-services.
              lo_data->set_selected_data(
                p_data_selection = if_wb_object_data_selection_co=>c_all_data
                p_data           = ls_srvb ).
            ELSEIF ls_target-type = 'SRVD'.
              CREATE DATA lr_meta TYPE ('CL_SRVD_WB_OBJECT_DATA=>TY_METADATA_EXTENDED').
              ASSIGN lr_meta->* TO <ls_meta>.
              lo_data->get_selected_data(
                EXPORTING p_data_selection = if_wb_object_data_selection_co=>c_properties
                IMPORTING p_data           = <ls_meta> ).
              ASSIGN COMPONENT 'SRVD_SOURCE_TYPE' OF STRUCTURE <ls_meta> TO <lv_any>.
              IF sy-subrc = 0.
                <lv_any> = 'S'.
              ENDIF.
              lo_data->set_selected_data(
                p_data_selection = if_wb_object_data_selection_co=>c_properties
                p_data           = <ls_meta> ).
            ELSEIF ls_target-type = 'BDEF' AND ls_in-implementation_type IS NOT INITIAL.
              CREATE DATA lr_meta TYPE ('CL_BLUE_SOURCE_OBJECT_DATA=>TY_METADATA').
              ASSIGN lr_meta->* TO <ls_meta>.
              lo_data->get_selected_data(
                EXPORTING p_data_selection = if_wb_object_data_selection_co=>c_properties
                IMPORTING p_data           = <ls_meta> ).
              lv_own = abap_false.
              ASSIGN COMPONENT 'ADT_TEMPLATE' OF STRUCTURE <ls_meta> TO <ls_templ>.
              IF sy-subrc = 0.
                ASSIGN COMPONENT 'PROPERTIES' OF STRUCTURE <ls_templ> TO <lt_prop>.
                IF sy-subrc = 0.
                  CREATE DATA lr_line LIKE LINE OF <lt_prop>.
                  ASSIGN lr_line->* TO <ls_prop>.
                  ASSIGN COMPONENT 'KEY' OF STRUCTURE <ls_prop> TO <lv_any>.
                  IF sy-subrc = 0.
                    <lv_any> = 'implementation_type'.
                    ASSIGN COMPONENT 'VALUE' OF STRUCTURE <ls_prop> TO <lv_any>.
                    IF sy-subrc = 0.
                      <lv_any> = ls_in-implementation_type.
                      INSERT <ls_prop> INTO TABLE <lt_prop>.
                      lv_own = abap_true.
                    ENDIF.
                  ENDIF.
                ENDIF.
              ENDIF.
              IF lv_own = abap_false.
                ev_subrc = 8.
                ev_message = 'Cannot pass implementation_type on this release. Nothing changed'.
                EXIT.
              ENDIF.
              lo_data->set_selected_data(
                p_data_selection = if_wb_object_data_selection_co=>c_properties
                p_data           = <ls_meta> ).
            ENDIF.

            lo_op = cl_wb_object_operator_factory=>create_object_operator(
              object_type       = ls_wbtype
              object_key        = lv_key
              transport_request = lv_tr ).
            IF lv_new IS INITIAL AND ls_target-type <> 'SRVB'.
*             properties only: the persistence writes its initial source
              lo_op->create(
                EXPORTING
                  io_object_data    = lo_data
                  data_selection    = if_wb_object_data_selection_co=>c_properties
                  version           = 'I'
                  package           = ls_target-devclass
                  transport_request = lv_tr
                IMPORTING
                  logger            = lo_log ).
            ELSE.
              IF lv_new IS NOT INITIAL.
                lo_data->set_content( lv_new ).
              ENDIF.
              lo_op->create(
                EXPORTING
                  io_object_data    = lo_data
                  version           = 'I'
                  package           = ls_target-devclass
                  transport_request = lv_tr
                IMPORTING
                  logger            = lo_log ).
            ENDIF.
            ls_out-saved = abap_true.
            IF lv_tr IS NOT INITIAL.
              ls_out-recorded = abap_true.
              ls_out-korrnum = lv_tr.
            ENDIF.
            collect_log.
            IF ls_out-errors IS NOT INITIAL.
              ev_subrc = 8.
              ev_message = |{ ls_target-name } was created as inactive version, but with errors|.
            ENDIF.

*         =============================================================
          WHEN 'PUBLISH' OR 'UNPUBLISH'.
            IF ls_t000-cccategory = 'C'.
              ev_subrc = 8.
              ev_message = 'SAP does not publish in a customizing client (category C). Nothing changed'.
              EXIT.
            ENDIF.
            IF strlen( ls_target-name ) > 30.
              ev_subrc = 8.
              ev_message = 'OData V4 publish: binding name longer than 30 characters. Nothing changed'.
              EXIT.
            ENDIF.
            SELECT SINGLE uname FROM dwinactiv INTO lv_uname
              WHERE object = ls_target-type AND obj_name = ls_target-name.
            IF sy-subrc = 0.
              ev_subrc = 8.
              ev_message = |{ ls_target-name } has an inactive version: activate it first. Nothing changed|.
              EXIT.
            ENDIF.
            ls_wbtype-objtype_tr = ls_target-type.
            ls_wbtype-subtype_wb = 'SVB'.
            lv_key = ls_target-name.
            lo_op = cl_wb_object_operator_factory=>create_object_operator(
              object_type = ls_wbtype
              object_key  = lv_key ).
            lo_op->read(
              EXPORTING version = 'A'
              IMPORTING eo_object_data = lo_data ).
            IF lo_data IS BOUND.
              lo_data->get_selected_data(
                EXPORTING p_data_selection = if_wb_object_data_selection_co=>c_all_data
                IMPORTING p_data           = ls_srvb ).
            ENDIF.
            IF ls_srvb-content-bind_type <> 'ODATA'
               OR ls_srvb-content-bind_type_version <> 'V4'.
              ev_subrc = 8.
              ev_message = |{ ls_target-name }: only an active OData V4 binding can be published here (V2: use ADT). Nothing changed|.
              EXIT.
            ENDIF.

            lv_group = ls_target-name.
            IF lv_op = 'PUBLISH'.
              lv_publish = abap_true.
            ENDIF.
            ls_out-published = /iwfnd/cl_v4_cof_facade=>is_group_published( lv_group ).
            IF ls_out-published = lv_publish.
              EXIT.
            ENDIF.

            ls_binding-srvb_name = ls_target-name.
            ls_binding-bind_type_impl = ls_target-name.
            CREATE OBJECT lo_odatav4.
            CLEAR lx_root.
            TRY.
                IF lv_publish = abap_true.
                  lo_odatav4->if_srvb_binding_type~execute_action_binding_type(
                    is_binding_details = ls_binding
                    iv_action_name     = 'LOCAL_PUBLISH' ).
                ELSE.
                  lo_odatav4->if_srvb_binding_type~execute_action_binding_type(
                    is_binding_details = ls_binding
                    iv_action_name     = 'LOCAL_UNPUBLISH' ).
                ENDIF.
                COMMIT WORK AND WAIT.
              CATCH cx_root INTO lx_root.
                ROLLBACK WORK.
                ev_subrc = 8.
                ev_message = |{ lv_op } failed:|.
                WHILE lx_root IS BOUND.
                  ev_message = |{ ev_message } { lx_root->get_text( ) }|.
                  lx_root = lx_root->previous.
                ENDWHILE.
            ENDTRY.

            ls_out-published = /iwfnd/cl_v4_cof_facade=>is_group_published( lv_group ).
            IF ls_out-published = lv_publish.
              ls_out-changed = abap_true.
            ELSEIF ev_subrc = 0.
              ev_subrc = 8.
              ev_message = |{ lv_op } ran without error but the publication state did not change|.
            ENDIF.

*         =============================================================
          WHEN 'ACTIVATE'.
            LOOP AT lt_target INTO ls_target.
              ls_wbtype-objtype_tr = ls_target-type.
              CASE ls_target-type.
                WHEN 'DDLS'.
                  ls_wbtype-subtype_wb = 'DF'.
                WHEN 'DDLX'.
                  ls_wbtype-subtype_wb = 'EX'.
                WHEN 'BDEF'.
                  ls_wbtype-subtype_wb = 'BDO'.
                WHEN 'SRVD'.
                  ls_wbtype-subtype_wb = 'SRV'.
                WHEN 'SRVB'.
                  ls_wbtype-subtype_wb = 'SVB'.
              ENDCASE.
              lv_key = ls_target-name.
              CLEAR lv_tr.
              IF ls_target-devclass(1) <> '$'.
                lv_tr = ls_in-transport.
              ENDIF.
              lo_op = cl_wb_object_operator_factory=>create_object_operator(
                object_type       = ls_wbtype
                object_key        = lv_key
                transport_request = lv_tr ).
              CLEAR: lo_log, lx_root.
*             without dialogs the activator "cancels" when the check finds
*             errors; the checklist (passed by reference) still holds them
              TRY.
                  lo_op->activate( IMPORTING logger = lo_log ).
                CATCH cx_wb_object_operation_error INTO lx_root.
                  lv_line = lx_root->get_text( ).
              ENDTRY.

*             errors may only be in the log: check log and inactive list
              lv_own = abap_false.
              SELECT SINGLE uname FROM dwinactiv INTO lv_uname
                WHERE object = ls_target-type AND obj_name = ls_target-name
                  AND uname = sy-uname.
              IF sy-subrc = 0.
                lv_own = abap_true.
              ENDIF.
              collect_log.
              IF lx_root IS BOUND OR lv_own = abap_true
                 OR ( lo_log IS BOUND AND lo_log->has_error_messages( ) = abap_true ).
                ev_subrc = 8.
                ev_message = |Activation of { ls_target-type } { ls_target-name } failed|.
                IF lx_root IS BOUND.
                  ev_message = |{ ev_message }: { lv_line }|.
                ENDIF.
                EXIT.
              ENDIF.
              CLEAR ls_obj.
              ls_obj-type = ls_target-type.
              ls_obj-name = ls_target-name.
              APPEND ls_obj TO ls_out-objects.
            ENDLOOP.
            IF ev_subrc = 0.
              ls_out-activated = abap_true.
            ENDIF.
        ENDCASE.
      ENDDO.
    CATCH cx_root INTO lx_root.
      ev_subrc = 8.
      ev_message = |{ lv_op }:|.
      WHILE lx_root IS BOUND.
        ev_message = |{ ev_message } { lx_root->get_text( ) }|.
        lx_root = lx_root->previous.
      ENDWHILE.
      IF ls_out-saved = abap_true.
        ev_message = |{ ev_message } (the change was already saved)|.
      ENDIF.
  ENDTRY.

  IF lv_locked = abap_true.
    IF lv_lock_type = 'DDLS'.
      CALL FUNCTION 'DEQUEUE_ESDICT'
        EXPORTING
          mode_rsdeo = lv_enqmode
          objtype    = ls_dict-objtype
          objname    = ls_dict-objname
          _scope     = '1'.
    ELSE.
      CALL FUNCTION 'DEQUEUE_ESWB_EO'
        EXPORTING
          mode_wbs_enqueue_stru = lv_enqmode
          objtype               = ls_wbs-objtype
          objname               = ls_wbs-objname
          _scope                = '1'.
    ENDIF.
  ENDIF.

  ev_result = /ui2/cl_json=>serialize(
    data = ls_out pretty_name = /ui2/cl_json=>pretty_mode-low_case ).
ENDFUNCTION.
