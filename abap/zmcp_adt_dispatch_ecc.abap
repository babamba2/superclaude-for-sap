FUNCTION zmcp_adt_dispatch
  IMPORTING
    VALUE(iv_action) TYPE string
    VALUE(iv_params) TYPE string
  EXPORTING
    VALUE(ev_subrc)   TYPE i
    VALUE(ev_message) TYPE string
    VALUE(ev_result)  TYPE string.

* ZMCP_ADT_DISPATCH — ECC variant (ABAP 7.40 / ECC).
*
* Divergences from the S/4HANA primary (abap/zmcp_adt_dispatch.abap):
*   1. Inline FUNCTION signature (no `*"Local Interface:` comment block) —
*      required because the ADT REST API used by the Step 9a installer
*      rejects comment-block parameter declarations.
*   2. `RS_CUA_INTERNAL_FETCH` table parameter TIT typed as `rsmpe_titt`
*      (not `rsmpe_tit`). ECC 7.40's FM signature expects `_titt`; passing
*      `_tit` fails with "parameter TIT — types match, but not the length".
*   3. Screen containers / fields declared using the FM's TABLES-parameter
*      table types `DYCATT_TAB` / `DYFATC_TAB` directly, because the line
*      type `RPY_DYFIELD` does not exist (not on S/4HANA either).
*   4. DYNPRO_INSERT flow logic typed `RPY_DYFLOW` (LINE CHAR 72) instead
*      of `SWBSE_MAX_LINE_TAB`; 7.40 exception list of RPY_DYNPRO_INSERT.
*   5. CUA_WRITE passes the mandatory 7.40 parameter TR_KEY (TRKEY) to
*      `RS_CUA_INTERNAL_WRITE`; exceptions NOT_FOUND / INVALID_DATA.
*
* Supported actions:
*   DYNPRO_INSERT  — create screen   (RPY_DYNPRO_INSERT)
*   DYNPRO_READ    — read screen     (RPY_DYNPRO_READ)
*   DYNPRO_DELETE  — delete screen   (RS_SCRP_DELETE; ECC has no RPY_DYNPRO_DELETE)
*   Both screen writes take `transport` and record LIMU DYNP on it first
*   (FORM dynpro_corr), so no transport dialog opens in the RFC session.
*   TEXTPOOL_CORR  — record LIMU REPT <program> on `transport` before
*                    ZMCP_ADT_TEXTPOOL writes the text pool (INSERT TEXTPOOL
*                    never records anything itself) (FORM textpool_corr)
*   CUA_FETCH      — read GUI status (RS_CUA_INTERNAL_FETCH)
*   CUA_WRITE      — write GUI status (RS_CUA_INTERNAL_WRITE)
*   CUA_DELETE     — delete GUI status (RS_CUA_DELETE)
*   TABLE_READ     — read-only SELECT on a customizing / system table
*                    (delivery class C, G, E, S, W) or a listed repository
*                    table (CMOD, TSTC, DDIC metadata, transport keys, job /
*                    update / IDoc headers for ops-health-check), or a
*                    customer table (Z*, Y*, own namespace) of any class with
*                    the caller's SE16 authority, personal data excepted; the
*                    MCP server's GetSqlQuery / GetTableContents fallback, as
*                    ECC has no ADT data preview

* BIZ_EXECUTE    - business action, forwards to ZMCP_BIZ_EXECUTE (FORM biz_execute)
* FM_PROXY       - calls an allow-listed helper FM that is not remote-enabled,
*                  for RFC clients (NCo backend) (FORM fm_proxy)
* REMOTE_READ    - read-only rows of one table in another system through an
*                  SM59 ABAP destination with RFC_READ_TABLE (FORM remote_read)
*   REMOTE_COUNT   — rows of one table in another system through an SM59
*                  destination (EM_GET_NUMBER_OF_ENTRIES) (FORM remote_count)
* MSAG_UPDATE    - add / change / delete messages of a Z/Y message class,
*                  forwards to ZMCP_MSAG_UPDATE (FORM msag_update)
* CTS_MANAGE     - create / change a transport request (ADT cannot on BASIS < 7.50),
*                  forwards to ZMCP_CTS_MANAGE (FORM cts_manage)
* SOURCE         - source access for the OData source backend,
*                  forwards to ZMCP_ADT_SOURCE (FORM source_access)

  CLEAR: ev_subrc, ev_message, ev_result.

  TRY.
      CASE iv_action.
        WHEN 'DYNPRO_INSERT'.
          PERFORM dynpro_insert USING iv_params
                                CHANGING ev_subrc ev_message ev_result.
        WHEN 'DYNPRO_READ'.
          PERFORM dynpro_read USING iv_params
                              CHANGING ev_subrc ev_message ev_result.
        WHEN 'DYNPRO_DELETE'.
          PERFORM dynpro_delete USING iv_params
                                CHANGING ev_subrc ev_message ev_result.
        WHEN 'TEXTPOOL_CORR'.
          PERFORM textpool_corr USING iv_params
                                CHANGING ev_subrc ev_message ev_result.
        WHEN 'CUA_FETCH'.
          PERFORM cua_fetch USING iv_params
                            CHANGING ev_subrc ev_message ev_result.
        WHEN 'CUA_WRITE'.
          PERFORM cua_write USING iv_params
                            CHANGING ev_subrc ev_message ev_result.
        WHEN 'CUA_DELETE'.
          PERFORM cua_delete USING iv_params
                             CHANGING ev_subrc ev_message ev_result.
        WHEN 'TABLE_READ'.
          PERFORM table_read USING iv_params
                             CHANGING ev_subrc ev_message ev_result.
        WHEN 'DUMP_LIST'.
          PERFORM dump_list USING iv_params
                            CHANGING ev_subrc ev_message ev_result.
        WHEN 'BIZ_EXECUTE'.
          PERFORM biz_execute USING iv_params
                              CHANGING ev_subrc ev_message ev_result.
        WHEN 'FM_PROXY'.
          PERFORM fm_proxy USING iv_params
                           CHANGING ev_subrc ev_message ev_result.
        WHEN 'REMOTE_READ'.
          PERFORM remote_read USING iv_params
                              CHANGING ev_subrc ev_message ev_result.
        WHEN 'REMOTE_COUNT'.
          PERFORM remote_count USING iv_params
                              CHANGING ev_subrc ev_message ev_result.
        WHEN 'MSAG_UPDATE'.
          PERFORM msag_update USING iv_params
                              CHANGING ev_subrc ev_message ev_result.
        WHEN 'CTS_MANAGE'.
          PERFORM cts_manage USING iv_params
                             CHANGING ev_subrc ev_message ev_result.
        WHEN 'SOURCE'.
          PERFORM source_access USING iv_params
                                CHANGING ev_subrc ev_message ev_result.
        WHEN OTHERS.
          ev_subrc = 4.
          ev_message = |Unknown action: { iv_action }|.
      ENDCASE.
    CATCH cx_root INTO DATA(lx_root).
      ev_subrc = 8.
      ev_message = lx_root->get_text( ).
  ENDTRY.

ENDFUNCTION.


*&---------------------------------------------------------------------*
*& Form DYNPRO_INSERT (ECC 7.40)
*&---------------------------------------------------------------------*
* params: program, dynpro, dynpro_data (JSON string, same contract as the
*         S/4 variant: HEADER / CONTAINERS / FIELDS_TO_CONTAINERS /
*         FLOW_LOGIC = [{LINE}] - also the shape DYNPRO_READ returns).
* ECC 7.40 RPY_DYNPRO_INSERT interface:
*   HEADER LIKE RPY_DYHEAD, CONTAINERS TYPE DYCATT_TAB,
*   FIELDS_TO_CONTAINERS TYPE DYFATC_TAB, FLOW_LOGIC LIKE RPY_DYFLOW
*   (one component LINE CHAR 72) - all mandatory; PARAMS optional.
* Same semantics as S/4: SUPPRESS_EXIST_CHECKS = 'X', so an existing
* screen is overwritten in place (UpdateScreen no longer deletes first).
* Because that flag also skips the TRDIR check, the program is checked here.
* params: transport — request for LIMU DYNP; required outside $ packages.
FORM dynpro_insert USING iv_params TYPE string
                   CHANGING ev_subrc   TYPE i
                            ev_message TYPE string
                            ev_result  TYPE string.

  TYPES: BEGIN OF ty_flow_in,
           line TYPE string,
         END OF ty_flow_in,
         ty_flow_in_tab TYPE STANDARD TABLE OF ty_flow_in WITH DEFAULT KEY.

  DATA: BEGIN OF ls_input,
          program     TYPE string,
          dynpro      TYPE string,
          dynpro_data TYPE string,
          transport   TYPE string,
        END OF ls_input.

  DATA: lv_prog     TYPE syrepid,
        lv_dynnr    TYPE sydynnr,
        lv_korrnum  TYPE trkorr,
        lv_use_korr TYPE c LENGTH 1.

  DATA: BEGIN OF ls_dynpro,
          header               TYPE rpy_dyhead,
          containers           TYPE dycatt_tab,
          fields_to_containers TYPE dyfatc_tab,
          flow_logic           TYPE ty_flow_in_tab,
        END OF ls_dynpro.

  DATA: lt_flow    TYPE STANDARD TABLE OF rpy_dyflow WITH DEFAULT KEY,
        ls_flow    TYPE rpy_dyflow,
        ls_flow_in TYPE ty_flow_in,
        lv_lineno  TYPE i,
        lv_name    TYPE trdir-name,
        lv_sap_msg TYPE string.

  /ui2/cl_json=>deserialize(
    EXPORTING json = iv_params
    CHANGING  data = ls_input ).

  /ui2/cl_json=>deserialize(
    EXPORTING json = ls_input-dynpro_data
    CHANGING  data = ls_dynpro ).

  " Screen key: fall back to the call parameters, program in upper case.
  IF ls_dynpro-header-program IS INITIAL.
    ls_dynpro-header-program = ls_input-program.
  ENDIF.
  IF ls_dynpro-header-screen IS INITIAL.
    ls_dynpro-header-screen = ls_input-dynpro.
  ENDIF.
  ls_dynpro-header-screen = |{ ls_dynpro-header-screen ALPHA = IN WIDTH = 4 }|.
  TRANSLATE ls_dynpro-header-program TO UPPER CASE.

  SELECT SINGLE name FROM trdir INTO lv_name
    WHERE name = ls_dynpro-header-program.
  IF sy-subrc <> 0.
    ev_subrc   = 4.
    ev_message = |Program { ls_dynpro-header-program } does not exist|.
    RETURN.
  ENDIF.

  " Flow logic: text lines -> RPY_DYFLOW (LINE CHAR 72). Trailing blanks
  " and CR (CRLF input) are dropped; a longer line is rejected, not cut.
  LOOP AT ls_dynpro-flow_logic INTO ls_flow_in.
    lv_lineno = sy-tabix.
    ls_flow_in-line = replace( val = ls_flow_in-line regex = `\s+$` with = `` ).
    IF strlen( ls_flow_in-line ) > 72.
      ev_subrc   = 4.
      ev_message = |Flow logic line { lv_lineno } is longer than 72 characters|.
      RETURN.
    ENDIF.
    ls_flow-line = ls_flow_in-line.
    APPEND ls_flow TO lt_flow.
  ENDLOOP.

  lv_prog  = ls_dynpro-header-program.
  lv_dynnr = ls_dynpro-header-screen.
  PERFORM dynpro_corr USING lv_prog lv_dynnr ls_input-transport
                      CHANGING ev_subrc ev_message lv_korrnum.
  IF ev_subrc <> 0.
    RETURN.
  ENDIF.
  IF lv_korrnum IS NOT INITIAL.
    lv_use_korr = abap_true.
  ENDIF.

  CLEAR sy-msgid.
  CALL FUNCTION 'RPY_DYNPRO_INSERT'
    EXPORTING
      header                   = ls_dynpro-header
      suppress_exist_checks    = abap_true
      corrnum                  = lv_korrnum
      use_corrnum_immediatedly = lv_use_korr
    TABLES
      containers             = ls_dynpro-containers
      fields_to_containers   = ls_dynpro-fields_to_containers
      flow_logic             = lt_flow
    EXCEPTIONS
      cancelled              = 1
      already_exists         = 2
      program_not_exists     = 3
      not_executed           = 4
      missing_required_field = 5
      illegal_field_value    = 6
      field_not_allowed      = 7
      not_generated          = 8
      illegal_field_position = 9
      OTHERS                 = 10.

  ev_subrc = sy-subrc.
  IF ev_subrc <> 0.
    IF sy-msgid IS NOT INITIAL.
      MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno
        WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_sap_msg.
    ENDIF.
    IF ev_subrc = 8.
      " The screen is already stored; only GENERATE DYNPRO failed.
      ev_message = |Screen { ls_dynpro-header-program }/{ ls_dynpro-header-screen } saved but not generated (sy-subrc=8)|.
    ELSE.
      ev_message = |RPY_DYNPRO_INSERT failed (sy-subrc={ ev_subrc })|.
    ENDIF.
    IF lv_sap_msg IS NOT INITIAL.
      ev_message = |{ ev_message }: { lv_sap_msg }|.
    ENDIF.
  ELSE.
    ev_message = |Screen { ls_dynpro-header-program }/{ ls_dynpro-header-screen } created|.
    ev_result  = '{}'.
  ENDIF.

ENDFORM.


*&---------------------------------------------------------------------*
*& Form DYNPRO_READ
*&---------------------------------------------------------------------*
FORM dynpro_read USING iv_params TYPE string
                 CHANGING ev_subrc   TYPE i
                          ev_message TYPE string
                          ev_result  TYPE string.

  DATA: BEGIN OF ls_input,
          program TYPE string,
          dynpro  TYPE string,
        END OF ls_input.

  /ui2/cl_json=>deserialize(
    EXPORTING json = iv_params
    CHANGING  data = ls_input ).

  DATA: ls_header TYPE rpy_dyhead,
        lt_cont   TYPE dycatt_tab,
        lt_fields TYPE dyfatc_tab,
        lt_flow   TYPE STANDARD TABLE OF rpy_dyflow WITH DEFAULT KEY.

  CALL FUNCTION 'RPY_DYNPRO_READ'
    EXPORTING
      progname             = CONV syrepid( to_upper( ls_input-program ) )
      dynnr                = CONV sydynnr( ls_input-dynpro )
    IMPORTING
      header               = ls_header
    TABLES
      containers           = lt_cont
      fields_to_containers = lt_fields
      flow_logic           = lt_flow
    EXCEPTIONS
      cancelled            = 1
      not_found            = 2
      permission_error     = 3
      OTHERS               = 4.

  ev_subrc = sy-subrc.
  IF sy-subrc <> 0.
    ev_message = |RPY_DYNPRO_READ failed (sy-subrc={ sy-subrc })|.
  ELSE.
    DATA: BEGIN OF ls_result,
            header               TYPE rpy_dyhead,
            containers           TYPE dycatt_tab,
            fields_to_containers TYPE dyfatc_tab,
            flow_logic           TYPE STANDARD TABLE OF rpy_dyflow WITH DEFAULT KEY,
          END OF ls_result.
    ls_result-header               = ls_header.
    ls_result-containers           = lt_cont.
    ls_result-fields_to_containers = lt_fields.
    ls_result-flow_logic           = lt_flow.
    ev_result  = /ui2/cl_json=>serialize( data = ls_result ).
    ev_message = 'OK'.
  ENDIF.

ENDFORM.


*&---------------------------------------------------------------------*
*& Form DYNPRO_DELETE
*&---------------------------------------------------------------------*
FORM dynpro_delete USING iv_params TYPE string
                   CHANGING ev_subrc   TYPE i
                            ev_message TYPE string
                            ev_result  TYPE string.

  DATA: BEGIN OF ls_input,
          program   TYPE string,
          dynpro    TYPE string,
          transport TYPE string,
        END OF ls_input.

  DATA: lv_prog    TYPE syrepid,
        lv_dynnr   TYPE sydynnr,
        lv_korrnum TYPE trkorr,
        lv_sap_msg TYPE string.

  /ui2/cl_json=>deserialize(
    EXPORTING json = iv_params
    CHANGING  data = ls_input ).

  lv_prog  = to_upper( ls_input-program ).
  lv_dynnr = |{ ls_input-dynpro ALPHA = IN WIDTH = 4 }|.

  " RS_SCRP_DELETE runs with SUPPRESS_CHECKS = 'X': its own checks open a
  " confirmation popup and re-lock the program that the MCP caller already
  " holds. Existence is checked here instead.
  SELECT SINGLE prog FROM d020s INTO lv_prog
    WHERE prog = lv_prog AND dnum = lv_dynnr.
  IF sy-subrc <> 0.
    ev_subrc   = 4.
    ev_message = |Screen { lv_prog }/{ lv_dynnr } does not exist|.
    RETURN.
  ENDIF.

  PERFORM dynpro_corr USING lv_prog lv_dynnr ls_input-transport
                      CHANGING ev_subrc ev_message lv_korrnum.
  IF ev_subrc <> 0.
    RETURN.
  ENDIF.

  CLEAR sy-msgid.
  CALL FUNCTION 'RS_SCRP_DELETE'
    EXPORTING
      dynnr                  = lv_dynnr
      progname               = lv_prog
      suppress_checks        = abap_true
      with_popup             = space
    CHANGING
      corrnum                = lv_korrnum
    EXCEPTIONS
      enqueued_by_user       = 1
      enqueue_system_failure = 2
      not_executed           = 3
      not_exists             = 4
      no_modify_permission   = 5
      popup_canceled         = 6
      OTHERS                 = 7.

  ev_subrc = sy-subrc.
  IF ev_subrc <> 0.
    IF sy-msgid IS NOT INITIAL.
      MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno
        WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_sap_msg.
    ENDIF.
    ev_message = |RS_SCRP_DELETE failed (sy-subrc={ ev_subrc }): { lv_sap_msg }|.
  ELSE.
    ev_message = |Screen { lv_prog }/{ lv_dynnr } deleted|.
    ev_result  = '{}'.
  ENDIF.

ENDFORM.


*&---------------------------------------------------------------------*
*& Form DYNPRO_CORR
*&---------------------------------------------------------------------*
* Records LIMU DYNP <program><screen> on the caller's request before a
* screen is written or deleted, without any dialog. RPY_DYNPRO_INSERT and
* RS_SCRP_DELETE call RS_CORR_INSERT themselves with dialog; in an RFC
* session that fails with "Sending of dynpro SAPLSTRD ... not possible".
* Once the entry sits in a task of the caller they find it and ask nothing.
* Local package ($...): nothing to record. Otherwise a request is required.
* ev_korrnum: the request or task RS_CORR_INSERT used ('' when local).
FORM dynpro_corr USING iv_program   TYPE syrepid
                       iv_dynpro    TYPE sydynnr
                       iv_transport TYPE string
                 CHANGING ev_subrc   TYPE i
                          ev_message TYPE string
                          ev_korrnum TYPE trkorr.

  DATA: lv_devclass TYPE tadir-devclass,
        lv_masterl  TYPE tadir-masterlang,
        lv_fugr     TYPE tadir-obj_name,
        lv_object   TYPE e071-obj_name,
        lv_korrnum  TYPE trkorr,
        lv_sap_msg  TYPE string.

  CLEAR: ev_subrc, ev_message, ev_korrnum.

  " Customer screens only: the standard FMs' own authority, lock and
  " modification checks are bypassed on the delete path.
  IF NOT ( iv_program CP 'Z*' OR iv_program CP 'Y*'
        OR iv_program CP 'SAPMZ*' OR iv_program CP 'SAPMY*'
        OR iv_program CP 'SAPLZ*' OR iv_program CP 'SAPLY*' ).
    ev_subrc   = 4.
    ev_message = |Program { iv_program } is not a customer (Z/Y) program; its screens are not changed|.
    RETURN.
  ENDIF.

  SELECT SINGLE devclass masterlang FROM tadir
    INTO (lv_devclass, lv_masterl)
    WHERE pgmid = 'R3TR' AND object = 'PROG' AND obj_name = iv_program.
  IF sy-subrc <> 0 AND iv_program CP 'SAPL*'.
    " Function group main program SAPL<group>.
    lv_fugr = iv_program+4.
    SELECT SINGLE devclass masterlang FROM tadir
      INTO (lv_devclass, lv_masterl)
      WHERE pgmid = 'R3TR' AND object = 'FUGR' AND obj_name = lv_fugr.
  ENDIF.
  IF sy-subrc <> 0.
    ev_subrc   = 4.
    ev_message = |No TADIR entry for program { iv_program }|.
    RETURN.
  ENDIF.
  IF lv_devclass IS INITIAL.
    ev_subrc   = 4.
    ev_message = |Program { iv_program } has no package in TADIR|.
    RETURN.
  ENDIF.
  IF lv_devclass(1) = '$'.
    RETURN.
  ENDIF.
  IF iv_transport IS INITIAL.
    ev_subrc   = 4.
    ev_message = |Transport request required: program { iv_program } is in package { lv_devclass }|.
    RETURN.
  ENDIF.

  lv_korrnum = to_upper( iv_transport ).
  " Object key as the Screen Painter builds it: program (40) + screen (4).
  lv_object       = iv_program.
  lv_object+40(4) = iv_dynpro.

  CLEAR sy-msgid.
  CALL FUNCTION 'RS_CORR_INSERT'
    EXPORTING
      object                   = lv_object
      object_class             = 'SCRP'
      global_lock              = space
      devclass                 = lv_devclass
      korrnum                  = lv_korrnum
      use_korrnum_immediatedly = abap_true
      master_language          = lv_masterl
      suppress_dialog          = abap_true
    IMPORTING
      korrnum                  = ev_korrnum
    EXCEPTIONS
      cancelled                = 1
      permission_failure       = 2
      unknown_objectclass      = 3
      OTHERS                   = 4.

  IF sy-subrc <> 0.
    ev_subrc = sy-subrc.
    IF sy-msgid IS NOT INITIAL.
      MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno
        WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_sap_msg.
    ENDIF.
    ev_message = |Screen { iv_program }/{ iv_dynpro } could not be recorded on { lv_korrnum } | &&
                 |(RS_CORR_INSERT sy-subrc={ ev_subrc }): { lv_sap_msg }. | &&
                 |The request must be modifiable and hold a task of user { sy-uname }.|.
    CLEAR ev_korrnum.
    RETURN.
  ENDIF.
  IF ev_korrnum IS INITIAL.
    ev_korrnum = lv_korrnum.
  ENDIF.

ENDFORM.


*&---------------------------------------------------------------------*
*& Form TEXTPOOL_CORR
*&---------------------------------------------------------------------*
* Records LIMU REPT <program> (the text pool) on the caller's request,
* without any dialog, before ZMCP_ADT_TEXTPOOL writes the pool. INSERT
* TEXTPOOL never touches the transport system, so without this step the
* texts change in the system but no request carries them. RS_CORR_INSERT
* object class 'TEXT' maps to LIMU REPT (SAPLSEUQ determine_lock_key).
* Same checks as dynpro_corr: Z/Y programs only, local package ($...)
* records nothing, any other package needs a request.
* params: program, transport.
* ev_result: {"korrnum":"<request or task used>","local":true|false}.
FORM textpool_corr USING iv_params TYPE string
                   CHANGING ev_subrc   TYPE i
                            ev_message TYPE string
                            ev_result  TYPE string.

  DATA: BEGIN OF ls_input,
          program   TYPE string,
          transport TYPE string,
        END OF ls_input.

  DATA: lv_program  TYPE syrepid,
        lv_devclass TYPE tadir-devclass,
        lv_masterl  TYPE tadir-masterlang,
        lv_fugr     TYPE tadir-obj_name,
        lv_object   TYPE e071-obj_name,
        lv_korrnum  TYPE trkorr,
        lv_used     TYPE trkorr,
        lv_sap_msg  TYPE string.

  /ui2/cl_json=>deserialize(
    EXPORTING json = iv_params
    CHANGING  data = ls_input ).

  lv_program = to_upper( ls_input-program ).
  IF lv_program IS INITIAL.
    ev_subrc   = 4.
    ev_message = 'Parameter program is required'.
    RETURN.
  ENDIF.

  IF NOT ( lv_program CP 'Z*' OR lv_program CP 'Y*'
        OR lv_program CP 'SAPMZ*' OR lv_program CP 'SAPMY*'
        OR lv_program CP 'SAPLZ*' OR lv_program CP 'SAPLY*' ).
    ev_subrc   = 4.
    ev_message = |Program { lv_program } is not a customer (Z/Y) program; its text pool is not recorded|.
    RETURN.
  ENDIF.

  SELECT SINGLE devclass masterlang FROM tadir
    INTO (lv_devclass, lv_masterl)
    WHERE pgmid = 'R3TR' AND object = 'PROG' AND obj_name = lv_program.
  IF sy-subrc <> 0 AND lv_program CP 'SAPL*'.
    " Function group main program SAPL<group>.
    lv_fugr = lv_program+4.
    SELECT SINGLE devclass masterlang FROM tadir
      INTO (lv_devclass, lv_masterl)
      WHERE pgmid = 'R3TR' AND object = 'FUGR' AND obj_name = lv_fugr.
  ENDIF.
  IF sy-subrc <> 0.
    ev_subrc   = 4.
    ev_message = |No TADIR entry for program { lv_program }|.
    RETURN.
  ENDIF.
  IF lv_devclass IS INITIAL.
    ev_subrc   = 4.
    ev_message = |Program { lv_program } has no package in TADIR|.
    RETURN.
  ENDIF.
  IF lv_devclass(1) = '$'.
    ev_result = '{"korrnum":"","local":true}'.
    RETURN.
  ENDIF.
  IF ls_input-transport IS INITIAL.
    ev_subrc   = 4.
    ev_message = |Transport request required: program { lv_program } is in package { lv_devclass }|.
    RETURN.
  ENDIF.

  lv_korrnum = to_upper( ls_input-transport ).
  lv_object  = lv_program.

  CLEAR sy-msgid.
  CALL FUNCTION 'RS_CORR_INSERT'
    EXPORTING
      object                   = lv_object
      object_class             = 'TEXT'
      global_lock              = space
      devclass                 = lv_devclass
      korrnum                  = lv_korrnum
      use_korrnum_immediatedly = abap_true
      master_language          = lv_masterl
      suppress_dialog          = abap_true
    IMPORTING
      korrnum                  = lv_used
    EXCEPTIONS
      cancelled                = 1
      permission_failure       = 2
      unknown_objectclass      = 3
      OTHERS                   = 4.

  IF sy-subrc <> 0.
    ev_subrc = sy-subrc.
    IF sy-msgid IS NOT INITIAL.
      MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno
        WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_sap_msg.
    ENDIF.
    ev_message = |Text pool of { lv_program } could not be recorded on { lv_korrnum } | &&
                 |(RS_CORR_INSERT sy-subrc={ ev_subrc }): { lv_sap_msg }. | &&
                 |The request must be modifiable and hold a task of user { sy-uname }.|.
    RETURN.
  ENDIF.
  IF lv_used IS INITIAL.
    lv_used = lv_korrnum.
  ENDIF.

  ev_result = |\{"korrnum":"{ lv_used }","local":false\}|.

ENDFORM.


*&---------------------------------------------------------------------*
*& Form CUA_FETCH (ECC: rsmpe_titt)
*&---------------------------------------------------------------------*
FORM cua_fetch USING iv_params TYPE string
               CHANGING ev_subrc   TYPE i
                        ev_message TYPE string
                        ev_result  TYPE string.

  DATA: BEGIN OF ls_input,
          program  TYPE string,
          language TYPE string,
        END OF ls_input.

  /ui2/cl_json=>deserialize(
    EXPORTING json = iv_params
    CHANGING  data = ls_input ).

  DATA: ls_adm TYPE rsmpe_adm,
        lt_sta TYPE TABLE OF rsmpe_stat,
        lt_fun TYPE TABLE OF rsmpe_funt,
        lt_men TYPE TABLE OF rsmpe_men,
        lt_mtx TYPE TABLE OF rsmpe_mnlt,
        lt_act TYPE TABLE OF rsmpe_act,
        lt_but TYPE TABLE OF rsmpe_but,
        lt_pfk TYPE TABLE OF rsmpe_pfk,
        lt_set TYPE TABLE OF rsmpe_staf,
        lt_doc TYPE TABLE OF rsmpe_atrt,
        lt_tit TYPE TABLE OF rsmpe_titt,
        lt_biv TYPE TABLE OF rsmpe_buts.

  DATA: lv_lang TYPE sy-langu.
  IF ls_input-language IS NOT INITIAL.
    lv_lang = ls_input-language(1).
  ELSE.
    lv_lang = sy-langu.
  ENDIF.

  CALL FUNCTION 'RS_CUA_INTERNAL_FETCH'
    EXPORTING
      program         = CONV syrepid( to_upper( ls_input-program ) )
      language        = lv_lang
      state           = 'A'
    IMPORTING
      adm             = ls_adm
    TABLES
      sta             = lt_sta
      fun             = lt_fun
      men             = lt_men
      mtx             = lt_mtx
      act             = lt_act
      but             = lt_but
      pfk             = lt_pfk
      set             = lt_set
      doc             = lt_doc
      tit             = lt_tit
      biv             = lt_biv
    EXCEPTIONS
      not_found       = 1
      unknown_version = 2
      OTHERS          = 3.

  ev_subrc = sy-subrc.
  IF sy-subrc <> 0.
    ev_message = |RS_CUA_INTERNAL_FETCH failed (sy-subrc={ sy-subrc })|.
  ELSE.
    DATA: BEGIN OF ls_result,
            adm TYPE rsmpe_adm,
            sta TYPE TABLE OF rsmpe_stat WITH DEFAULT KEY,
            fun TYPE TABLE OF rsmpe_funt WITH DEFAULT KEY,
            men TYPE TABLE OF rsmpe_men  WITH DEFAULT KEY,
            mtx TYPE TABLE OF rsmpe_mnlt WITH DEFAULT KEY,
            act TYPE TABLE OF rsmpe_act  WITH DEFAULT KEY,
            but TYPE TABLE OF rsmpe_but  WITH DEFAULT KEY,
            pfk TYPE TABLE OF rsmpe_pfk  WITH DEFAULT KEY,
            set TYPE TABLE OF rsmpe_staf WITH DEFAULT KEY,
            doc TYPE TABLE OF rsmpe_atrt WITH DEFAULT KEY,
            tit TYPE TABLE OF rsmpe_titt WITH DEFAULT KEY,
            biv TYPE TABLE OF rsmpe_buts WITH DEFAULT KEY,
          END OF ls_result.
    ls_result-adm = ls_adm.
    ls_result-sta = lt_sta.
    ls_result-fun = lt_fun.
    ls_result-men = lt_men.
    ls_result-mtx = lt_mtx.
    ls_result-act = lt_act.
    ls_result-but = lt_but.
    ls_result-pfk = lt_pfk.
    ls_result-set = lt_set.
    ls_result-doc = lt_doc.
    ls_result-tit = lt_tit.
    ls_result-biv = lt_biv.
    ev_result  = /ui2/cl_json=>serialize( data = ls_result ).
    ev_message = 'OK'.
  ENDIF.

ENDFORM.


*&---------------------------------------------------------------------*
*& Form CUA_WRITE (ECC: rsmpe_titt)
*&---------------------------------------------------------------------*
FORM cua_write USING iv_params TYPE string
               CHANGING ev_subrc   TYPE i
                        ev_message TYPE string
                        ev_result  TYPE string.

  DATA: BEGIN OF ls_input,
          program  TYPE string,
          language TYPE string,
          cua_data TYPE string,
        END OF ls_input.

  /ui2/cl_json=>deserialize(
    EXPORTING json = iv_params
    CHANGING  data = ls_input ).

  DATA: BEGIN OF ls_cua,
          adm TYPE rsmpe_adm,
          sta TYPE TABLE OF rsmpe_stat WITH DEFAULT KEY,
          fun TYPE TABLE OF rsmpe_funt WITH DEFAULT KEY,
          men TYPE TABLE OF rsmpe_men  WITH DEFAULT KEY,
          mtx TYPE TABLE OF rsmpe_mnlt WITH DEFAULT KEY,
          act TYPE TABLE OF rsmpe_act  WITH DEFAULT KEY,
          but TYPE TABLE OF rsmpe_but  WITH DEFAULT KEY,
          pfk TYPE TABLE OF rsmpe_pfk  WITH DEFAULT KEY,
          set TYPE TABLE OF rsmpe_staf WITH DEFAULT KEY,
          doc TYPE TABLE OF rsmpe_atrt WITH DEFAULT KEY,
          tit TYPE TABLE OF rsmpe_titt WITH DEFAULT KEY,
          biv TYPE TABLE OF rsmpe_buts WITH DEFAULT KEY,
        END OF ls_cua.

  /ui2/cl_json=>deserialize(
    EXPORTING json = ls_input-cua_data
    CHANGING  data = ls_cua ).

  DATA: lv_lang TYPE sy-langu.
  IF ls_input-language IS NOT INITIAL.
    lv_lang = ls_input-language(1).
  ELSE.
    lv_lang = sy-langu.
  ENDIF.

  " ECC 7.40: TR_KEY (LIKE TRKEY) is a mandatory IMPORTING parameter of
  " RS_CUA_INTERNAL_WRITE (omitting it -> CX_SY_DYN_CALL_PARAM_MISSING).
  " OBJ_TYPE must fit the program type (PROG for 1/M, FUGR for F) or the
  " FM raises INVALID_DATA; SUB_NAME drives the tree / TCODE index.
  DATA: ls_tr_key  TYPE trkey,
        lv_prog    TYPE trdir-name,
        lv_subc    TYPE trdir-subc,
        lv_ns      TYPE string,
        lv_rest    TYPE string,
        lv_sap_msg TYPE string.

  lv_prog = to_upper( ls_input-program ).
  SELECT SINGLE subc FROM trdir INTO lv_subc WHERE name = lv_prog.
  IF lv_subc = 'F'.
    ls_tr_key-obj_type = 'FUGR'.
    IF lv_prog(1) = '/'.
      FIND REGEX '^(/[^/]+/)SAPL(.+)$' IN lv_prog SUBMATCHES lv_ns lv_rest.
      ls_tr_key-obj_name = lv_ns && lv_rest.
    ELSE.
      ls_tr_key-obj_name = lv_prog+4.
    ENDIF.
  ELSE.
    ls_tr_key-obj_type = 'PROG'.
    ls_tr_key-obj_name = lv_prog.
  ENDIF.
  ls_tr_key-sub_type = 'CUAD'.
  ls_tr_key-sub_name = lv_prog.
  SELECT SINGLE devclass FROM tadir INTO ls_tr_key-devclass
    WHERE pgmid    = 'R3TR'
      AND object   = ls_tr_key-obj_type
      AND obj_name = ls_tr_key-obj_name.

  CALL FUNCTION 'RS_CUA_INTERNAL_WRITE'
    EXPORTING
      program         = lv_prog
      language        = lv_lang
      tr_key          = ls_tr_key
      adm             = ls_cua-adm
      state           = 'A'
    TABLES
      sta             = ls_cua-sta
      fun             = ls_cua-fun
      men             = ls_cua-men
      mtx             = ls_cua-mtx
      act             = ls_cua-act
      but             = ls_cua-but
      pfk             = ls_cua-pfk
      set             = ls_cua-set
      doc             = ls_cua-doc
      tit             = ls_cua-tit
      biv             = ls_cua-biv
    EXCEPTIONS
      not_found       = 1
      invalid_data    = 2
      OTHERS          = 3.

  ev_subrc = sy-subrc.
  IF ev_subrc <> 0.
    ev_message = |RS_CUA_INTERNAL_WRITE failed (sy-subrc={ ev_subrc })|.
    IF sy-msgid IS NOT INITIAL.
      MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno
        WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_sap_msg.
      ev_message = |{ ev_message }: { lv_sap_msg }|.
    ENDIF.
  ELSE.
    ev_message = |CUA written for { ls_input-program }|.
    ev_result  = '{"written":true}'.
  ENDIF.

ENDFORM.


*&---------------------------------------------------------------------*
*& Form CUA_DELETE
*&---------------------------------------------------------------------*
FORM cua_delete USING iv_params TYPE string
                CHANGING ev_subrc   TYPE i
                         ev_message TYPE string
                         ev_result  TYPE string.

  DATA: BEGIN OF ls_input,
          program TYPE string,
          status  TYPE string,
        END OF ls_input.

  /ui2/cl_json=>deserialize(
    EXPORTING json = iv_params
    CHANGING  data = ls_input ).

  CALL FUNCTION 'RS_CUA_DELETE'
    EXPORTING
      report    = CONV syrepid( to_upper( ls_input-program ) )
    EXCEPTIONS
      not_found = 1
      OTHERS    = 2.

  ev_subrc = sy-subrc.
  IF sy-subrc <> 0.
    ev_message = |RS_CUA_DELETE failed (sy-subrc={ sy-subrc })|.
  ELSE.
    ev_message = |CUA deleted for { ls_input-program }|.
    ev_result  = '{"deleted":true}'.
  ENDIF.

ENDFORM.


*&---------------------------------------------------------------------*
*& Form TABLE_READ - read-only SELECT on a customizing / system table
*&---------------------------------------------------------------------*
* Used by the MCP server where the ADT data preview is missing (BASIS < 7.50):
* GetSqlQuery / GetTableContents on customizing and system tables (CMOD,
* GGB, BTE, VOFM, T100, IMG structure and documentation, configuration
* tables for config-to-document), DDIC metadata and transport keys.
* params: table_name, field_list (string table), condition, max_rows,
*         count_only ('X': no rows, only how many match the condition)
* result: rows (array of objects) and count; with count_only
*         {"rows":[],"count":N,"counted":true} - the same allow rules apply
FORM table_read USING iv_params TYPE string CHANGING ev_subrc TYPE i ev_message TYPE string ev_result TYPE string.
  TYPES ty_names TYPE STANDARD TABLE OF string WITH DEFAULT KEY.
  DATA: BEGIN OF ls_input,
          table_name TYPE string,
          field_list TYPE ty_names,
          condition  TYPE string,
          max_rows   TYPE i,
          " 'X' when the MCP blocklist profile is off: skip the delivery-class rule
          all_tables TYPE string,
          " 'X': count the matching rows instead of reading them
          count_only TYPE string,
          " 'X': only say whether the table may be read (view_read asks for each base table)
          check_only TYPE string,
        END OF ls_input.
  DATA: lv_vclass TYPE dd25l-viewclass,
        lv_vall   TYPE string.
  DATA: lv_code   TYPE string,
        lv_bad    TYPE abap_bool,
        lv_total  TYPE p LENGTH 16 DECIMALS 0.
  DATA: lv_tab    TYPE tabname,
        lv_where  TYPE string,
        lv_upper  TYPE string,
        lv_max    TYPE i,
        lv_count  TYPE i,
        lv_cnt    TYPE string,
        lt_sel    TYPE ty_names,
        lt_comp   TYPE cl_abap_structdescr=>component_table,
        lt_keep   TYPE cl_abap_structdescr=>component_table,
        ls_comp   TYPE abap_componentdescr,
        lo_struct TYPE REF TO cl_abap_structdescr,
        lo_line   TYPE REF TO cl_abap_structdescr,
        lo_table  TYPE REF TO cl_abap_tabledescr,
        lr_data   TYPE REF TO data,
        lx_sql    TYPE REF TO cx_sy_dynamic_osql_error,
        lv_field  TYPE string,
        lv_rows   TYPE string,
        lv_class  TYPE dd02l-contflag,
        lv_dd_subrc TYPE sy-subrc,
        lv_cust   TYPE c LENGTH 1,
        lv_why    TYPE string,
        lt_view   TYPE abap_component_view_tab,
        ls_view   TYPE abap_simple_componentdescr.
  FIELD-SYMBOLS: <lt_data> TYPE STANDARD TABLE.

  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_input ).
  lv_tab = to_upper( condense( ls_input-table_name ) ).

  " Allow rule: customizing and system tables only - never business data.
  " Delivery class C/G (customizing), E/S (control / system) and W (system
  " tables maintained by the system: repository directory TADIR / TDEVC /
  " TRDIR, inactive objects DWINACTV) pass, plus a fixed list of tables the
  " older dispatchers already accepted: CMOD, transaction codes, BAdI
  " definitions / implementations (SXS_*, SXC_*, ENHHEADER),
  " DDIC metadata and the transport key tables for change history.
  " Application (A) and temporary (L) data stay closed, and so do tables
  " that hold credentials or user master data whatever their class.
  " Of the PFCG tables only the role design (definition, texts, flags,
  " composite contents, menu T-codes, authorization values, org levels)
  " and the role-user assignment (user ID and validity) are readable -
  " for role-matrix documents.
  " For ops-health-check the operations headers are listed by name though
  " their class is L / A: job headers and steps (TBTCO, TBTCP), update
  " request headers (VBHDR) and IDoc control records (EDIDC). Job logs,
  " update data (VBDATA, VBMOD) and IDoc data / status texts stay closed.
  IF lv_tab = 'RFCDES' OR lv_tab = 'RSECTAB' OR lv_tab = 'RSECACTB'
     OR lv_tab CP 'USR*' OR lv_tab CP 'UST*'
     OR ( lv_tab CP 'AGR_*' AND lv_tab <> 'AGR_DEFINE' AND lv_tab <> 'AGR_TEXTS'
          AND lv_tab <> 'AGR_FLAGS' AND lv_tab <> 'AGR_AGRS' AND lv_tab <> 'AGR_TCODES'
          AND lv_tab <> 'AGR_1251' AND lv_tab <> 'AGR_1252' AND lv_tab <> 'AGR_USERS' )
     OR lv_tab CP 'SSF_PSE*' OR lv_tab CP 'STRUST*' OR lv_tab CP 'SNC*'
     OR lv_tab CP 'TRUSTED*' OR lv_tab CP 'RSAU*'.
    ev_subrc = 4. ev_message = |TABLE_READ: table { lv_tab } is not allowed|. ev_result = '{}'.
    RETURN.
  ENDIF.
  " a dictionary view: read with its base tables under these rules (FORM view_read)
  SELECT SINGLE viewclass FROM dd25l INTO lv_vclass
    WHERE viewname = lv_tab AND as4local = 'A'.
  IF sy-subrc = 0.
    lv_vall = ls_input-all_tables.
    PERFORM view_read USING lv_tab lv_vclass ls_input-condition ls_input-max_rows ls_input-count_only lv_vall ls_input-check_only ls_input-field_list
                      CHANGING ev_subrc ev_message ev_result.
    RETURN.
  ENDIF.
  IF lv_tab <> 'MODACT' AND lv_tab <> 'MODATTR' AND lv_tab <> 'MODSAP'
     AND lv_tab <> 'TSTC' AND lv_tab <> 'TSTCP'
     AND lv_tab <> 'DD02L' AND lv_tab <> 'DD02T' AND lv_tab <> 'DD03L' AND lv_tab <> 'DD03T'
     AND lv_tab <> 'DD04L' AND lv_tab <> 'DD04T' AND lv_tab <> 'DD07L' AND lv_tab <> 'DD07T'
     AND lv_tab <> 'DD26S' AND lv_tab <> 'DD27S' AND lv_tab <> 'DD28S'
     AND lv_tab <> 'DD01L' AND lv_tab <> 'DD01T' AND lv_tab <> 'DD05S' AND lv_tab <> 'DD08L'
     AND lv_tab <> 'DD30L' AND lv_tab <> 'DD30T' AND lv_tab <> 'DD31S' AND lv_tab <> 'DD35L'
     AND lv_tab <> 'DD40L' AND lv_tab <> 'DD40T'
     AND lv_tab <> 'TVDIR' AND lv_tab <> 'OBJH' AND lv_tab <> 'OBJS' AND lv_tab <> 'OBJT'
     AND lv_tab <> 'E070' AND lv_tab <> 'E07T' AND lv_tab <> 'E071' AND lv_tab <> 'E071K'
     AND lv_tab <> 'SXS_ATTR' AND lv_tab <> 'SXC_EXIT' AND lv_tab <> 'SXC_ATTR'
     AND lv_tab <> 'SXC_CLASS' AND lv_tab <> 'ENHHEADER'
     AND lv_tab <> 'TBTCO' AND lv_tab <> 'TBTCP' AND lv_tab <> 'VBHDR' AND lv_tab <> 'EDIDC'.
    SELECT SINGLE contflag FROM dd02l INTO lv_class
      WHERE tabname = lv_tab AND as4local = 'A' AND as4vers = '0000'
        AND tabclass IN ('TRANSP','POOL','CLUSTER').
    lv_dd_subrc = sy-subrc.
    IF lv_dd_subrc <> 0 OR ( lv_class <> 'C' AND lv_class <> 'G'
                             AND lv_class <> 'E' AND lv_class <> 'S'
                             AND lv_class <> 'W' ).
      " Blocklist profile off (all_tables = 'X'): business tables are readable
      " too, but only with the caller's own SE16 table authority
      " (S_TABU_DIS / S_TABU_NAM). The credential guard above stays in force.
      " Otherwise customer tables (Z*, Y*, this system's own namespaces) of any
      " delivery class are readable with the same SE16 authority, except
      " personal data (HR / payroll names, an employee-number field); SAP's
      " business tables stay closed.
      IF ls_input-all_tables <> 'X'.
        CLEAR: lv_cust, lv_why.
        IF lv_dd_subrc = 0.
          PERFORM table_read_customer USING lv_tab CHANGING lv_cust lv_why.
        ENDIF.
        IF lv_cust <> 'X'.
          ev_subrc = 4. ev_message = |TABLE_READ: table { lv_tab } is not allowed|. ev_result = '{}'.
          RETURN.
        ENDIF.
        IF lv_why IS NOT INITIAL.
          ev_subrc = 4. ev_message = |TABLE_READ: table { lv_tab } { lv_why } and is not readable|. ev_result = '{}'.
          RETURN.
        ENDIF.
      ENDIF.
      CALL FUNCTION 'VIEW_AUTHORITY_CHECK'
        EXPORTING
          view_action                = 'S'
          view_name                  = lv_tab
          no_warning_for_clientindep = 'X'
        EXCEPTIONS
          OTHERS                     = 1.
      IF sy-subrc <> 0.
        ev_subrc = 4. ev_message = |TABLE_READ: no display authorization for table { lv_tab }|. ev_result = '{}'.
        RETURN.
      ENDIF.
    ENDIF.
  ENDIF.

  " view_read asks whether a base table may be read: the rules above, nothing read
  IF ls_input-check_only = 'X'.
    ev_subrc = 0. ev_message = 'OK'. ev_result = '{"checked":true}'.
    RETURN.
  ENDIF.

  " The condition must stay on this table: no sub-queries.
  lv_where = ls_input-condition.
  PERFORM condition_code USING lv_where CHANGING lv_code lv_bad.
  IF lv_bad = abap_true.
    ev_subrc = 4. ev_message = 'TABLE_READ: the condition has an unclosed literal, a comment or a line break'. ev_result = '{}'.
    RETURN.
  ENDIF.
  lv_upper = to_upper( lv_code ).
  IF lv_upper CS 'SELECT' OR lv_upper CS ' FROM ' OR lv_upper CS 'JOIN'.
    ev_subrc = 4. ev_message = 'TABLE_READ: sub-queries are not allowed in the condition'. ev_result = '{}'.
    RETURN.
  ENDIF.

  IF ls_input-count_only = 'X'.
    TRY.
        SELECT COUNT(*) FROM (lv_tab) INTO lv_total
          WHERE (lv_where).
      CATCH cx_sy_dynamic_osql_error INTO lx_sql.
        ev_subrc = 8. ev_message = lx_sql->get_text( ). ev_result = '{}'.
        RETURN.
    ENDTRY.
    lv_cnt = lv_total.
    CONDENSE lv_cnt.
    CONCATENATE '{"rows":[],"count":' lv_cnt ',"counted":true}' INTO ev_result.
    ev_subrc = 0.
    ev_message = 'OK'.
    RETURN.
  ENDIF.

  lv_max = ls_input-max_rows.
  IF lv_max <= 0. lv_max = 500. ENDIF.
  IF lv_max > 5000. lv_max = 5000. ENDIF.

  " Flat component list: fields inside an .INCLUDE count as table fields.
  lo_struct ?= cl_abap_typedescr=>describe_by_name( lv_tab ).
  lt_view = lo_struct->get_included_view( ).
  LOOP AT lt_view INTO ls_view.
    CLEAR ls_comp.
    ls_comp-name = ls_view-name.
    ls_comp-type = ls_view-type.
    APPEND ls_comp TO lt_comp.
  ENDLOOP.

  " Requested fields (all when none): each must exist on the table.
  IF ls_input-field_list IS INITIAL.
    lt_keep = lt_comp.
  ELSE.
    LOOP AT ls_input-field_list INTO lv_field.
      lv_field = to_upper( condense( lv_field ) ).
      READ TABLE lt_comp INTO ls_comp WITH KEY name = lv_field.
      IF sy-subrc <> 0.
        ev_subrc = 4. ev_message = |TABLE_READ: field { lv_field } is not on { lv_tab }|. ev_result = '{}'.
        RETURN.
      ENDIF.
      APPEND ls_comp TO lt_keep.
      APPEND lv_field TO lt_sel.
    ENDLOOP.
  ENDIF.

  lo_line  = cl_abap_structdescr=>create( p_components = lt_keep ).
  lo_table = cl_abap_tabledescr=>create( p_line_type = lo_line ).
  CREATE DATA lr_data TYPE HANDLE lo_table.
  ASSIGN lr_data->* TO <lt_data>.

  TRY.
      IF lt_sel IS INITIAL.
        SELECT * FROM (lv_tab) UP TO lv_max ROWS
          INTO CORRESPONDING FIELDS OF TABLE <lt_data>
          WHERE (lv_where).
      ELSE.
        SELECT (lt_sel) FROM (lv_tab) UP TO lv_max ROWS
          INTO CORRESPONDING FIELDS OF TABLE <lt_data>
          WHERE (lv_where).
      ENDIF.
    CATCH cx_sy_dynamic_osql_error INTO lx_sql.
      ev_subrc = 8. ev_message = lx_sql->get_text( ). ev_result = '{}'.
      RETURN.
  ENDTRY.

  lv_rows = /ui2/cl_json=>serialize( data = <lt_data> ).
  lv_count = lines( <lt_data> ).
  lv_cnt = lv_count.
  CONDENSE lv_cnt.
  CONCATENATE '{"rows":' lv_rows ',"count":' lv_cnt '}' INTO ev_result.
  ev_subrc = 0.
  ev_message = 'OK'.
ENDFORM.


*----------------------------------------------------------------------*
* TABLE_READ helper: is the table a customer table, and does it hold
* personal data? cv_cust = 'X' for Z*, Y* and namespaces this system
* develops (TRNSPACE role P, not an SAP namespace). cv_why is set when a
* customer table holds HR / payroll data or an employee number.
*----------------------------------------------------------------------*
FORM table_read_customer USING iv_tab TYPE tabname
                         CHANGING cv_cust TYPE c
                                  cv_why  TYPE string.
  DATA: lv_ns   TYPE string,
        lv_name TYPE trnspace-namespace,
        lv_role TYPE trnspace-role,
        lv_sap  TYPE trnspace-sapflag,
        lv_fld  TYPE dd03l-fieldname.

  CLEAR: cv_cust, cv_why.
  IF iv_tab CP 'Z*' OR iv_tab CP 'Y*'.
    cv_cust = 'X'.
  ELSEIF iv_tab CP '/*'.
    FIND REGEX '^(/[^/]+/)' IN iv_tab SUBMATCHES lv_ns.
    IF sy-subrc = 0.
      lv_name = lv_ns.
      SELECT SINGLE role sapflag FROM trnspace INTO (lv_role, lv_sap) WHERE namespace = lv_name.
      IF sy-subrc = 0 AND lv_role = 'P' AND lv_sap IS INITIAL.
        cv_cust = 'X'.
      ENDIF.
    ENDIF.
  ENDIF.
  IF cv_cust <> 'X'.
    RETURN.
  ENDIF.

  " Personal data: HR / payroll by name (PCL1..PCL4 are the HR clusters) ...
  IF iv_tab CP 'ZHR*' OR iv_tab CP 'YHR*' OR iv_tab CP 'Z_HR*' OR iv_tab CP 'Y_HR*'
     OR iv_tab CP '*PAYROLL*' OR iv_tab CP '*PAYSLIP*' OR iv_tab CP '*SALARY*' OR iv_tab CP '*WAGE*'
     OR iv_tab CP '*PCL1*' OR iv_tab CP '*PCL2*' OR iv_tab CP '*PCL3*' OR iv_tab CP '*PCL4*'.
    cv_why = 'holds HR / payroll data (personal data)'.
    RETURN.
  ENDIF.
  " ... or by an employee-number field.
  SELECT SINGLE fieldname FROM dd03l INTO lv_fld
    WHERE tabname = iv_tab AND as4local = 'A' AND as4vers = '0000'
      AND ( fieldname = 'PERNR' OR rollname = 'PERNR_D' OR rollname = 'P_PERNR' OR rollname = 'PERSNO' ).
  IF sy-subrc = 0.
    cv_why = |holds employee numbers (field { lv_fld }, personal data)|.
  ENDIF.
ENDFORM.

*&---------------------------------------------------------------------*
*& Form DUMP_LIST - ST22 runtime error headers for a date range
*&---------------------------------------------------------------------*
* The ADT dump feed (CL_SABP_RABAX_ADT_RES_DUMPS) only returns the last
* 24 hours on this release, whatever "from" is sent. This action lists
* older dumps the way RS_ST22_GET_DUMPS does: SNAP header rows (SEQNO 000)
* with the runtime error, program, include and line decoded from FLIST.
* Variable contents never leave SAP - only the header fields below.
* Authority: same checks as ST22 (CL_ST22_TOOLS); without S_ADMI_FCD ST22
* only the logon client is listed.
* params: date_from, date_to (YYYYMMDD or YYYY-MM-DD; default last 7 days),
*         user (optional), max_rows (default 200, max 1000)
* result: COUNT, TRUNCATED, DUMPS = [{DATUM, UZEIT, AHOST, UNAME, MANDT,
*         MODNO, RUNTIME_ERROR, PROGRAM, INCLUDE, LINE}]
FORM dump_list USING iv_params TYPE string CHANGING ev_subrc TYPE i ev_message TYPE string ev_result TYPE string.
  TYPES: BEGIN OF ty_dump,
           datum         TYPE snap-datum,
           uzeit         TYPE snap-uzeit,
           ahost         TYPE snap-ahost,
           uname         TYPE snap-uname,
           mandt         TYPE snap-mandt,
           modno         TYPE snap-modno,
           runtime_error TYPE string,
           program       TYPE string,
           include       TYPE string,
           line          TYPE string,
         END OF ty_dump.
  DATA: BEGIN OF ls_input,
          date_from TYPE string,
          date_to   TYPE string,
          user      TYPE string,
          max_rows  TYPE i,
        END OF ls_input.
  DATA: BEGIN OF ls_result,
          count     TYPE i,
          truncated TYPE abap_bool,
          dumps     TYPE STANDARD TABLE OF ty_dump WITH DEFAULT KEY,
        END OF ls_result.
  DATA: ls_snap  TYPE snap,
        ls_dump  TYPE ty_dump,
        lv_from  TYPE d,
        lv_to    TYPE d,
        lv_max   TYPE i,
        lv_fetch TYPE i,
        lv_x     TYPE i,
        lv_len   TYPE i,
        lv_found TYPE i,
        lv_tag   TYPE c LENGTH 2,
        lv_value TYPE string,
        lr_user  TYPE RANGE OF snap-uname,
        lr_mandt TYPE RANGE OF snap-mandt.
  FIELD-SYMBOLS <lv_buf> TYPE c.

  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_input ).

  IF cl_st22_tools=>check_user_authorization_st22( ) <> 'X'.
    ev_subrc = 4.
    ev_message = 'DUMP_LIST: no ST22 authorization (S_TCODE ST22, S_DEVELOP OBJTYPE ST22 or DEBUG, ACTVT 03)'.
    ev_result = '{}'.
    RETURN.
  ENDIF.
  IF cl_st22_tools=>check_user_authoriz_client( ) <> cl_st22_tools=>c_authorization_all_clients.
    lr_mandt = VALUE #( ( sign = 'I' option = 'EQ' low = sy-mandt ) ).
  ENDIF.

  REPLACE ALL OCCURRENCES OF '-' IN ls_input-date_from WITH ''.
  REPLACE ALL OCCURRENCES OF '-' IN ls_input-date_to WITH ''.
  lv_from = ls_input-date_from.
  lv_to   = ls_input-date_to.
  IF lv_to IS INITIAL.
    lv_to = sy-datum.
  ENDIF.
  IF lv_from IS INITIAL.
    lv_from = lv_to - 7.
  ENDIF.
  lv_max = ls_input-max_rows.
  IF lv_max <= 0 OR lv_max > 1000.
    lv_max = 200.
  ENDIF.
  lv_fetch = lv_max + 1.
  IF ls_input-user IS NOT INITIAL.
    lr_user = VALUE #( ( sign = 'I' option = 'EQ' low = to_upper( condense( ls_input-user ) ) ) ).
  ENDIF.

  SELECT * FROM snap INTO ls_snap UP TO lv_fetch ROWS
    WHERE datum BETWEEN lv_from AND lv_to
      AND seqno = '000'
      AND uname IN lr_user
      AND mandt IN lr_mandt
    ORDER BY datum DESCENDING uzeit DESCENDING.

    CLEAR ls_dump.
    MOVE-CORRESPONDING ls_snap TO ls_dump.

    " FLIST: stream of <tag(2)><length(3)><value>, ended by '%'
    " (same decoding as RS_ST22_GET_DUMPS: FC error, AP program, AI include, AL line)
    ASSIGN ls_snap-flist(1600) TO <lv_buf> RANGE ls_snap.
    CLEAR: lv_x, lv_found.
    TRY.
        WHILE lv_x < 1595 AND <lv_buf>+lv_x(1) <> '%' AND lv_found < 4.
          lv_tag = <lv_buf>+lv_x(2).
          lv_x = lv_x + 2.
          lv_len = <lv_buf>+lv_x(3).
          lv_x = lv_x + 3.
          IF lv_len < 0 OR lv_x + lv_len > 1600.
            EXIT.
          ENDIF.
          lv_value = <lv_buf>+lv_x(lv_len).
          CASE lv_tag.
            WHEN 'FC'. ls_dump-runtime_error = lv_value. lv_found = lv_found + 1.
            WHEN 'AP'. ls_dump-program       = lv_value. lv_found = lv_found + 1.
            WHEN 'AI'. ls_dump-include       = lv_value. lv_found = lv_found + 1.
            WHEN 'AL'. ls_dump-line          = condense( lv_value ). lv_found = lv_found + 1.
          ENDCASE.
          lv_x = lv_x + lv_len.
        ENDWHILE.
      CATCH cx_sy_conversion_error cx_sy_data_access_error.
        " inconsistent stream - keep the header fields
    ENDTRY.

    APPEND ls_dump TO ls_result-dumps.
  ENDSELECT.

  IF lines( ls_result-dumps ) > lv_max.
    DELETE ls_result-dumps FROM lv_max + 1.
    ls_result-truncated = abap_true.
  ENDIF.
  ls_result-count = lines( ls_result-dumps ).
  ev_result = /ui2/cl_json=>serialize( data = ls_result ).
  ev_message = |{ ls_result-count } dump(s) { lv_from }-{ lv_to }|.
ENDFORM.


*&---------------------------------------------------------------------*
*& Form BIZ_EXECUTE
*&---------------------------------------------------------------------*
* Business actions for backends that only reach ZMCP_ADT_DISPATCH
* (OData FunctionImport Dispatch). Forwards to the RFC FM
* ZMCP_BIZ_EXECUTE (function group ZMCP_BIZ, sc4sap abap/biz/) and wraps
* its exports. The SOAP backend calls ZMCP_BIZ_EXECUTE directly.
* params: action, mode, params (JSON object as a string), token, idem_key
* result: {"subrc":n,"message":"..","token":"..","result":<EV_RESULT JSON>}
* ev_subrc stays 0 when the FM ran: a business refusal (subrc 4 / 8) is
* an answer for the caller, not a dispatcher error. Dynamic call, so the
* dispatcher activates without ZMCP_BIZ installed.
FORM biz_execute USING iv_params TYPE string CHANGING ev_subrc TYPE i ev_message TYPE string ev_result TYPE string.
  DATA: BEGIN OF ls_in,
          action   TYPE string,
          mode     TYPE string,
          params   TYPE string,
          token    TYPE string,
          idem_key TYPE string,
        END OF ls_in.
  DATA: lv_fm    TYPE rs38l_fnam VALUE 'ZMCP_BIZ_EXECUTE',
        lv_subrc TYPE i,
        lv_msg   TYPE string,
        lv_res   TYPE string,
        lv_tok   TYPE string,
        lv_first TYPE c LENGTH 1.

  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_in ).

  CALL FUNCTION 'FUNCTION_EXISTS'
    EXPORTING
      funcname           = lv_fm
    EXCEPTIONS
      function_not_exist = 1
      OTHERS             = 2.
  IF sy-subrc <> 0.
    ev_subrc   = 4.
    ev_message = 'ZMCP_BIZ_EXECUTE is not installed on this system (sc4sap abap/biz)'.
    RETURN.
  ENDIF.

  CALL FUNCTION lv_fm
    EXPORTING
      iv_action   = ls_in-action
      iv_mode     = ls_in-mode
      iv_params   = ls_in-params
      iv_token    = ls_in-token
      iv_idem_key = ls_in-idem_key
    IMPORTING
      ev_subrc    = lv_subrc
      ev_message  = lv_msg
      ev_result   = lv_res
      ev_token    = lv_tok.

  lv_res = condense( lv_res ).
  IF lv_res IS INITIAL.
    lv_res = 'null'.
  ELSE.
    lv_first = lv_res.
    IF lv_first <> '{' AND lv_first <> '['.
      lv_res = /ui2/cl_json=>serialize( data = lv_res ).
    ENDIF.
  ENDIF.

  ev_result = |\{"subrc":{ lv_subrc },"message":{ /ui2/cl_json=>serialize( data = lv_msg ) },| &&
              |"token":{ /ui2/cl_json=>serialize( data = lv_tok ) },"result":{ lv_res }\}|.
  ev_subrc = 0.
ENDFORM.

*&---------------------------------------------------------------------*
*& Form FM_PROXY
*&---------------------------------------------------------------------*
* Calls one of the sc4sap helper FMs that are not remote-enabled, for
* RFC clients (NCo backend) that only reach remote-enabled FMs. Allow
* list only. Importing parameters arrive by name as strings and are
* converted to the FM's own parameter types; CHANGING / TABLES
* parameters are not supported.
* params: {"fm":"ZMCP_ADT_DDIC_TTYP",
*          "params":[{"name":"IV_ACTION","value":"READ"},...]}
* result: the FM's EXPORTING parameters as one JSON object, e.g.
*         {"EV_SUBRC":0,"EV_MESSAGE":"..","EV_RESULT":".."}
* ev_subrc 0 = the FM ran (its own EV_SUBRC is inside the result).
FORM fm_proxy USING iv_params TYPE string CHANGING ev_subrc TYPE i ev_message TYPE string ev_result TYPE string.
  TYPES: BEGIN OF ty_kv,
           name  TYPE string,
           value TYPE string,
         END OF ty_kv.
  DATA: BEGIN OF ls_in,
          fm     TYPE string,
          params TYPE STANDARD TABLE OF ty_kv WITH DEFAULT KEY,
        END OF ls_in.
  DATA: lt_allowed TYPE STANDARD TABLE OF rs38l_fnam WITH DEFAULT KEY,
        lv_fm      TYPE rs38l_fnam,
        lt_imp     TYPE STANDARD TABLE OF rsimp,
        lt_exp     TYPE STANDARD TABLE OF rsexp,
        lt_cha     TYPE STANDARD TABLE OF rscha,
        lt_tbl     TYPE STANDARD TABLE OF rstbl,
        lt_exc     TYPE STANDARD TABLE OF rsexc,
        lt_ptab    TYPE abap_func_parmbind_tab,
        ls_pbind   TYPE abap_func_parmbind,
        lt_etab    TYPE abap_func_excpbind_tab,
        ls_ebind   TYPE abap_func_excpbind,
        lv_type    TYPE string,
        lr_data    TYPE REF TO data,
        lv_rc      TYPE i,
        lv_json    TYPE string,
        lv_sep     TYPE string.
  FIELD-SYMBOLS: <ls_imp> TYPE rsimp,
                 <ls_exp> TYPE rsexp,
                 <ls_exc> TYPE rsexc,
                 <ls_kv>  TYPE ty_kv,
                 <lv_any> TYPE any.

  lt_allowed = VALUE #( ( 'ZMCP_ADT_DDIC_TABL_READ' ) ( 'ZMCP_ADT_DDIC_DTEL_READ' )
                        ( 'ZMCP_ADT_DDIC_DOMA_READ' ) ( 'ZMCP_ADT_DDIC_TTYP' )
                        ( 'ZMCP_ADT_DDIC_BADI' ) ( 'ZMCP_ADT_DDIC_INTROSPECT' )
                        ( 'ZMCP_WL_TCODE_USAGE' ) ( 'ZMCP_WL_JOB_USAGE' ) ).

  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_in ).
  lv_fm = to_upper( ls_in-fm ).
  READ TABLE lt_allowed TRANSPORTING NO FIELDS WITH KEY table_line = lv_fm.
  IF sy-subrc <> 0.
    ev_subrc = 4.
    ev_message = |FM_PROXY: { lv_fm } is not on the allow list|.
    RETURN.
  ENDIF.
  LOOP AT ls_in-params ASSIGNING <ls_kv>.
    TRANSLATE <ls_kv>-name TO UPPER CASE.
  ENDLOOP.

  CALL FUNCTION 'FUNCTION_IMPORT_INTERFACE'
    EXPORTING
      funcname           = lv_fm
    TABLES
      exception_list     = lt_exc
      export_parameter   = lt_exp
      import_parameter   = lt_imp
      changing_parameter = lt_cha
      tables_parameter   = lt_tbl
    EXCEPTIONS
      error_message      = 1
      function_not_found = 2
      invalid_name       = 3
      OTHERS             = 4.
  IF sy-subrc <> 0.
    ev_subrc = 4.
    ev_message = |FM_PROXY: { lv_fm } is not installed on this system|.
    RETURN.
  ENDIF.
  IF lt_cha IS NOT INITIAL OR lt_tbl IS NOT INITIAL.
    ev_subrc = 4.
    ev_message = |FM_PROXY: { lv_fm } has CHANGING / TABLES parameters (not supported)|.
    RETURN.
  ENDIF.

  LOOP AT lt_imp ASSIGNING <ls_imp>.
    READ TABLE ls_in-params ASSIGNING <ls_kv> WITH KEY name = <ls_imp>-parameter.
    IF sy-subrc <> 0.
      CONTINUE.
    ENDIF.
    lv_type = COND #( WHEN <ls_imp>-typ IS NOT INITIAL THEN <ls_imp>-typ ELSE <ls_imp>-dbfield ).
    IF lv_type IS INITIAL.
      lv_type = 'STRING'.
    ENDIF.
    CREATE DATA lr_data TYPE (lv_type).
    ASSIGN lr_data->* TO <lv_any>.
    <lv_any> = <ls_kv>-value.
    CLEAR ls_pbind.
    ls_pbind-name  = <ls_imp>-parameter.
    ls_pbind-kind  = abap_func_exporting.
    ls_pbind-value = lr_data.
    INSERT ls_pbind INTO TABLE lt_ptab.
  ENDLOOP.

  LOOP AT lt_exp ASSIGNING <ls_exp>.
    lv_type = COND #( WHEN <ls_exp>-typ IS NOT INITIAL THEN <ls_exp>-typ ELSE <ls_exp>-dbfield ).
    IF lv_type IS INITIAL.
      lv_type = 'STRING'.
    ENDIF.
    CREATE DATA lr_data TYPE (lv_type).
    CLEAR ls_pbind.
    ls_pbind-name  = <ls_exp>-parameter.
    ls_pbind-kind  = abap_func_importing.
    ls_pbind-value = lr_data.
    INSERT ls_pbind INTO TABLE lt_ptab.
  ENDLOOP.

  LOOP AT lt_exc ASSIGNING <ls_exc>.
    ls_ebind-name  = <ls_exc>-exception.
    ls_ebind-value = sy-tabix.
    INSERT ls_ebind INTO TABLE lt_etab.
  ENDLOOP.
  ls_ebind-name  = 'ERROR_MESSAGE'.
  ls_ebind-value = 90.
  INSERT ls_ebind INTO TABLE lt_etab.
  ls_ebind-name  = 'OTHERS'.
  ls_ebind-value = 99.
  INSERT ls_ebind INTO TABLE lt_etab.

  CALL FUNCTION lv_fm
    PARAMETER-TABLE lt_ptab
    EXCEPTION-TABLE lt_etab.
  lv_rc = sy-subrc.
  IF lv_rc <> 0.
    ev_subrc = 8.
    IF lv_rc = 90 AND sy-msgid IS NOT INITIAL.
      MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno
        WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO ev_message.
      ev_message = |FM_PROXY: { lv_fm }: { ev_message }|.
    ELSE.
      ev_message = |FM_PROXY: { lv_fm } raised an exception (sy-subrc { lv_rc })|.
    ENDIF.
    RETURN.
  ENDIF.

  lv_json = '{'.
  LOOP AT lt_exp ASSIGNING <ls_exp>.
    READ TABLE lt_ptab INTO ls_pbind WITH TABLE KEY name = <ls_exp>-parameter kind = abap_func_importing.
    IF sy-subrc <> 0.
      CONTINUE.
    ENDIF.
    ASSIGN ls_pbind-value->* TO <lv_any>.
    lv_json = |{ lv_json }{ lv_sep }"{ <ls_exp>-parameter }":{ /ui2/cl_json=>serialize( data = <lv_any> ) }|.
    lv_sep = ','.
  ENDLOOP.
  ev_result = |{ lv_json }\}|.
  ev_subrc = 0.
ENDFORM.

*&---------------------------------------------------------------------*
*& Form REMOTE_READ - read-only table rows from another system via RFC
*&---------------------------------------------------------------------*
* Reads rows of one table in another SAP system through an RFC
* destination the user names (SM59 ABAP connection, e.g. PRDCLNT100)
* with the standard RFC_READ_TABLE, so realistic test data sets can be
* built without installing anything there.
* Business tables are allowed on purpose; credential / user master
* tables stay closed and sub-queries are refused. The caller (MCP tool /
* CLI) applies the table blocklist before calling.
* params: destination, table_name, field_list (string table),
*         options (string table, WHERE lines of at most 72 characters),
*         max_rows, skip_rows
* result: destination, table, fields [{name,type,length,text}],
*         rows (array of objects, values as text), count
FORM remote_read USING iv_params TYPE string CHANGING ev_subrc TYPE i ev_message TYPE string ev_result TYPE string.
  TYPES ty_names TYPE STANDARD TABLE OF string WITH DEFAULT KEY.
  DATA: BEGIN OF ls_input,
          destination TYPE string,
          table_name  TYPE string,
          field_list  TYPE ty_names,
          options     TYPE ty_names,
          max_rows    TYPE i,
          skip_rows   TYPE i,
        END OF ls_input.
  DATA: lv_dest     TYPE rfcdest,
        lv_tab      TYPE tabname,
        lv_line     TYPE string,
        lv_all      TYPE string,
        lv_max      TYPE i,
        lv_skip     TYPE i,
        lv_msg(255) TYPE c,
        lv_val      TYPE string,
        lv_off      TYPE i,
        lv_len      TYPE i,
        lv_num      TYPE string,
        lv_sep      TYPE string,
        lv_fsep     TYPE string,
        lt_opt      TYPE STANDARD TABLE OF rfc_db_opt,
        ls_opt      TYPE rfc_db_opt,
        lt_fld      TYPE STANDARD TABLE OF rfc_db_fld,
        ls_fld      TYPE rfc_db_fld,
        lt_dat      TYPE STANDARD TABLE OF tab512,
        ls_dat      TYPE tab512,
        lt_json     TYPE ty_names.
  DATA: lv_code TYPE string,
        lv_bad  TYPE abap_bool.
  DATA lv_rfctype TYPE rfcdes-rfctype.
  " Destinations must be ABAP connections (SM59 type 3): RFC_READ_TABLE
  " exists only in an SAP system.
  CONSTANTS lc_abap_conn TYPE rfcdes-rfctype VALUE '3'.
  " Row cap per call (same as TABLE_READ); larger extracts page with skip_rows.
  CONSTANTS lc_max_rows TYPE i VALUE 5000.
  " Rows when the caller sends none: enough to see the data shape.
  CONSTANTS lc_default_rows TYPE i VALUE 100.
  " RFC_READ_TABLE OPTIONS line width (RFC_DB_OPT-TEXT is CHAR 72).
  CONSTANTS lc_option_width TYPE i VALUE 72.
  " RFC_READ_TABLE data line width (TAB512-WA is CHAR 512).
  CONSTANTS lc_data_width TYPE i VALUE 512.

  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_input ).

  " The caller names the destination (the tool asks the user); it must be an
  " ABAP connection maintained in SM59.
  lv_dest = condense( ls_input-destination ).
  IF lv_dest IS INITIAL.
    ev_subrc = 4. ev_message = 'REMOTE_READ: destination is required'. ev_result = '{}'.
    RETURN.
  ENDIF.
  SELECT SINGLE rfctype FROM rfcdes INTO lv_rfctype WHERE rfcdest = lv_dest.
  IF sy-subrc <> 0.
    ev_subrc = 4. ev_message = |REMOTE_READ: destination { lv_dest } is not defined in SM59|. ev_result = '{}'.
    RETURN.
  ENDIF.
  IF lv_rfctype <> lc_abap_conn.
    ev_subrc = 4. ev_message = |REMOTE_READ: destination { lv_dest } is not an ABAP connection (type { lv_rfctype })|. ev_result = '{}'.
    RETURN.
  ENDIF.

  lv_tab = to_upper( condense( ls_input-table_name ) ).
  IF lv_tab IS INITIAL.
    ev_subrc = 4. ev_message = 'REMOTE_READ: table_name is required'. ev_result = '{}'.
    RETURN.
  ENDIF.
  " Credentials, user master and security tables stay closed whatever the purpose.
  IF lv_tab = 'RFCDES' OR lv_tab = 'RSECTAB' OR lv_tab = 'RSECACTB'
     OR lv_tab CP 'USR*' OR lv_tab CP 'UST*' OR lv_tab CP 'AGR_*'
     OR lv_tab CP 'SSF_PSE*' OR lv_tab CP 'STRUST*' OR lv_tab CP 'SNC*'
     OR lv_tab CP 'TRUSTED*' OR lv_tab CP 'RSAU*'.
    ev_subrc = 4. ev_message = |REMOTE_READ: table { lv_tab } is not allowed|. ev_result = '{}'.
    RETURN.
  ENDIF.

  " WHERE lines: width check, each line's literals closed on that line, and no
  " sub-queries (checked on the joined code without literals, so a keyword split
  " across two lines is still caught).
  LOOP AT ls_input-options INTO lv_line.
    IF strlen( lv_line ) > lc_option_width.
      ev_subrc = 4. ev_message = |REMOTE_READ: options lines must be at most { lc_option_width } characters|. ev_result = '{}'.
      RETURN.
    ENDIF.
    PERFORM condition_code USING lv_line CHANGING lv_code lv_bad.
    IF lv_bad = abap_true.
      ev_subrc = 4. ev_message = 'REMOTE_READ: an options line has an unclosed literal, a comment or a line break'. ev_result = '{}'.
      RETURN.
    ENDIF.
    CONCATENATE lv_all lv_code INTO lv_all.
    CLEAR ls_opt.
    ls_opt-text = lv_line.
    APPEND ls_opt TO lt_opt.
  ENDLOOP.
  lv_all = to_upper( lv_all ).
  IF lv_all CS 'SELECT' OR lv_all CS 'JOIN'.
    ev_subrc = 4. ev_message = 'REMOTE_READ: sub-queries are not allowed in the condition'. ev_result = '{}'.
    RETURN.
  ENDIF.

  LOOP AT ls_input-field_list INTO lv_line.
    CLEAR ls_fld.
    ls_fld-fieldname = to_upper( condense( lv_line ) ).
    APPEND ls_fld TO lt_fld.
  ENDLOOP.

  lv_max = ls_input-max_rows.
  IF lv_max <= 0. lv_max = lc_default_rows. ENDIF.
  IF lv_max > lc_max_rows. lv_max = lc_max_rows. ENDIF.
  lv_skip = ls_input-skip_rows.
  IF lv_skip < 0. lv_skip = 0. ENDIF.

  CALL FUNCTION 'RFC_READ_TABLE'
    DESTINATION lv_dest
    EXPORTING
      query_table           = lv_tab
      rowcount              = lv_max
      rowskips              = lv_skip
    TABLES
      options               = lt_opt
      fields                = lt_fld
      data                  = lt_dat
    EXCEPTIONS
      table_not_available   = 1
      table_without_data    = 2
      option_not_valid      = 3
      field_not_valid       = 4
      not_authorized        = 5
      data_buffer_exceeded  = 6
      system_failure        = 7 MESSAGE lv_msg
      communication_failure = 8 MESSAGE lv_msg
      OTHERS                = 9.
  CASE sy-subrc.
    WHEN 0.
    WHEN 1. ev_subrc = 4. ev_message = |REMOTE_READ: table { lv_tab } is not available on { lv_dest }|.
    WHEN 2. ev_subrc = 4. ev_message = |REMOTE_READ: { lv_tab } has no database table on { lv_dest }|.
    WHEN 3. ev_subrc = 4. ev_message = 'REMOTE_READ: the WHERE condition is not valid'.
    WHEN 4. ev_subrc = 4. ev_message = |REMOTE_READ: a requested field is not on { lv_tab }|.
    WHEN 5. ev_subrc = 4. ev_message = |REMOTE_READ: the RFC user of { lv_dest } may not read { lv_tab } (S_TABU_DIS)|.
    WHEN 6. ev_subrc = 4. ev_message = |REMOTE_READ: a row is longer than { lc_data_width } characters - choose fewer fields|.
    WHEN 7. ev_subrc = 8. ev_message = |REMOTE_READ: system failure on { lv_dest }: { lv_msg }|.
    WHEN 8. ev_subrc = 8. ev_message = |REMOTE_READ: communication failure to { lv_dest }: { lv_msg }|.
    WHEN OTHERS. ev_subrc = 8. ev_message = |REMOTE_READ: RFC_READ_TABLE failed, sy-subrc { sy-subrc }|.
  ENDCASE.
  IF ev_subrc <> 0.
    ev_result = '{}'.
    RETURN.
  ENDIF.

  " Field list: name, ABAP type, length and short text.
  APPEND |\{"destination":"{ lv_dest }","table":"{ lv_tab }","fields":[| TO lt_json.
  CLEAR lv_sep.
  LOOP AT lt_fld INTO ls_fld.
    lv_val = ls_fld-fieldtext.
    PERFORM remote_read_escape CHANGING lv_val.
    lv_len = ls_fld-length.
    lv_num = lv_len.
    CONDENSE lv_num.
    APPEND |{ lv_sep }\{"name":"{ ls_fld-fieldname }","type":"{ ls_fld-type }","length":{ lv_num },"text":"{ lv_val }"\}| TO lt_json.
    lv_sep = ','.
  ENDLOOP.

  " Rows: each field cut from the fixed-width data line at its offset.
  APPEND '],"rows":[' TO lt_json.
  CLEAR lv_sep.
  LOOP AT lt_dat INTO ls_dat.
    APPEND |{ lv_sep }\{| TO lt_json.
    CLEAR lv_fsep.
    LOOP AT lt_fld INTO ls_fld.
      lv_off = ls_fld-offset.
      lv_len = ls_fld-length.
      IF lv_off + lv_len > lc_data_width.
        lv_len = lc_data_width - lv_off.
      ENDIF.
      CLEAR lv_val.
      IF lv_len > 0.
        lv_val = ls_dat-wa+lv_off(lv_len).
        SHIFT lv_val LEFT DELETING LEADING space.
        PERFORM remote_read_escape CHANGING lv_val.
      ENDIF.
      APPEND |{ lv_fsep }"{ ls_fld-fieldname }":"{ lv_val }"| TO lt_json.
      lv_fsep = ','.
    ENDLOOP.
    APPEND '}' TO lt_json.
    lv_sep = ','.
  ENDLOOP.

  lv_num = lines( lt_dat ).
  CONDENSE lv_num.
  APPEND |],"count":{ lv_num }\}| TO lt_json.
  CONCATENATE LINES OF lt_json INTO ev_result.
  ev_subrc = 0.
  ev_message = 'OK'.
ENDFORM.

*&---------------------------------------------------------------------*
*& Form REMOTE_READ_ESCAPE - escape a text value for a JSON string
*&---------------------------------------------------------------------*
FORM remote_read_escape CHANGING cv_text TYPE string.
  DATA lv_cr TYPE c LENGTH 1.
  lv_cr = cl_abap_char_utilities=>cr_lf. " first character = carriage return
  REPLACE ALL OCCURRENCES OF `\` IN cv_text WITH `\\`.
  REPLACE ALL OCCURRENCES OF `"` IN cv_text WITH `\"`.
  REPLACE ALL OCCURRENCES OF cl_abap_char_utilities=>horizontal_tab IN cv_text WITH `\t`.
  REPLACE ALL OCCURRENCES OF cl_abap_char_utilities=>newline IN cv_text WITH `\n`.
  REPLACE ALL OCCURRENCES OF lv_cr IN cv_text WITH `\r`.
ENDFORM.


*&---------------------------------------------------------------------*
*& Form MSAG_UPDATE - messages of a Z/Y message class (ZMCP_MSAG_UPDATE)
*&---------------------------------------------------------------------*
FORM msag_update USING iv_params TYPE string CHANGING ev_subrc TYPE i ev_message TYPE string ev_result TYPE string.
  DATA: BEGIN OF ls_input,
          message_class TYPE string,
          transport     TYPE string,
        END OF ls_input.
  DATA lv_subrc TYPE sysubrc.

  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_input ).
  CALL FUNCTION 'ZMCP_MSAG_UPDATE'
    EXPORTING iv_arbgb   = CONV arbgb( to_upper( condense( ls_input-message_class ) ) )
              iv_changes = iv_params
              iv_trkorr  = CONV trkorr( to_upper( condense( ls_input-transport ) ) )
    IMPORTING ev_subrc   = lv_subrc
              ev_message = ev_message
              ev_result  = ev_result.
  ev_subrc = lv_subrc.
  IF ev_result IS INITIAL. ev_result = '{}'. ENDIF.
ENDFORM.


*&---------------------------------------------------------------------*
*& Form CONDITION_CODE - a dynamic condition without its literals
*&---------------------------------------------------------------------*
* The keyword guards of TABLE_READ / REMOTE_READ look at the code of a
* condition, not at the values it compares: a name such as ZAAA_SELECTION
* inside quotes is a value (found 2026-12-01: such names were refused).
* Every literal ('...' or `...`, a doubled quote stays inside) becomes ''.
* cv_bad: a literal that is not closed, a comment (" or a leading *), a
* string template (|) or a line break - the caller refuses the condition.
FORM condition_code USING iv_text TYPE string CHANGING cv_code TYPE string cv_bad TYPE abap_bool.
  DATA: lv_len   TYPE i,
        lv_off   TYPE i,
        lv_ch    TYPE string,
        lv_next  TYPE string,
        lv_quote TYPE string,
        lv_sq    TYPE string,
        lv_bq    TYPE string,
        lv_dq    TYPE string.

  CLEAR: cv_code, cv_bad.
  lv_sq = `'`.
  lv_bq = '`'.
  lv_dq = `"`.
  lv_len = strlen( iv_text ).
  IF lv_len > 0 AND substring( val = iv_text len = 1 ) = `*`.
    cv_bad = abap_true.
    RETURN.
  ENDIF.
  WHILE lv_off < lv_len.
    lv_ch = substring( val = iv_text off = lv_off len = 1 ).
    lv_off = lv_off + 1.
    IF lv_quote IS INITIAL.
      IF lv_ch = lv_sq OR lv_ch = lv_bq.
        lv_quote = lv_ch.
        cv_code = cv_code && `''`.
      ELSEIF lv_ch = lv_dq OR lv_ch = `|`
          OR lv_ch = cl_abap_char_utilities=>newline
          OR lv_ch = cl_abap_char_utilities=>cr_lf(1).
        cv_bad = abap_true.
        RETURN.
      ELSE.
        cv_code = cv_code && lv_ch.
      ENDIF.
    ELSEIF lv_ch = lv_quote.
      " a doubled quote is part of the literal
      CLEAR lv_next.
      IF lv_off < lv_len.
        lv_next = substring( val = iv_text off = lv_off len = 1 ).
      ENDIF.
      IF lv_next = lv_quote.
        lv_off = lv_off + 1.
      ELSE.
        CLEAR lv_quote.
      ENDIF.
    ENDIF.
  ENDWHILE.
  IF lv_quote IS NOT INITIAL.
    cv_bad = abap_true.
  ENDIF.
ENDFORM.


*&---------------------------------------------------------------------*
*& Form REMOTE_COUNT - how many rows a table of another system has
*&---------------------------------------------------------------------*
* Counts one table in another SAP system through an SM59 destination with the
* standard remote function EM_GET_NUMBER_OF_ENTRIES (SELECT COUNT(*) in the
* destination's logon client). No condition: that function takes none. The
* tables closed to REMOTE_READ are closed here too; no row leaves the system.
* params: destination, table_name
* result: {"destination":..,"table":..,"count":N,"counted":true}
FORM remote_count USING iv_params TYPE string CHANGING ev_subrc TYPE i ev_message TYPE string ev_result TYPE string.
  DATA: BEGIN OF ls_input,
          destination TYPE string,
          table_name  TYPE string,
        END OF ls_input.
  DATA: lv_dest     TYPE rfcdest,
        lv_tab      TYPE tabname,
        lv_rfctype  TYPE rfcdes-rfctype,
        lv_msg(255) TYPE c,
        lv_num      TYPE string,
        lt_rows     TYPE STANDARD TABLE OF exp_tablrows,
        ls_row      TYPE exp_tablrows.
  CONSTANTS lc_abap_conn TYPE rfcdes-rfctype VALUE '3'.

  ev_result = '{}'.
  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_input ).
  lv_dest = condense( ls_input-destination ).
  IF lv_dest IS INITIAL.
    ev_subrc = 4. ev_message = 'REMOTE_COUNT: destination is required'.
    RETURN.
  ENDIF.
  SELECT SINGLE rfctype FROM rfcdes INTO lv_rfctype WHERE rfcdest = lv_dest.
  IF sy-subrc <> 0.
    ev_subrc = 4. ev_message = |REMOTE_COUNT: destination { lv_dest } is not defined in SM59|.
    RETURN.
  ENDIF.
  IF lv_rfctype <> lc_abap_conn.
    ev_subrc = 4. ev_message = |REMOTE_COUNT: destination { lv_dest } is not an ABAP connection (type { lv_rfctype })|.
    RETURN.
  ENDIF.

  lv_tab = to_upper( condense( ls_input-table_name ) ).
  IF lv_tab IS INITIAL.
    ev_subrc = 4. ev_message = 'REMOTE_COUNT: table_name is required'.
    RETURN.
  ENDIF.
  " Credentials, user master and security tables stay closed whatever the purpose.
  IF lv_tab = 'RFCDES' OR lv_tab = 'RSECTAB' OR lv_tab = 'RSECACTB'
     OR lv_tab CP 'USR*' OR lv_tab CP 'UST*' OR lv_tab CP 'AGR_*'
     OR lv_tab CP 'SSF_PSE*' OR lv_tab CP 'STRUST*' OR lv_tab CP 'SNC*'
     OR lv_tab CP 'TRUSTED*' OR lv_tab CP 'RSAU*'.
    ev_subrc = 4. ev_message = |REMOTE_COUNT: table { lv_tab } is not allowed|.
    RETURN.
  ENDIF.

  ls_row-tabname = lv_tab.
  APPEND ls_row TO lt_rows.
  CALL FUNCTION 'EM_GET_NUMBER_OF_ENTRIES'
    DESTINATION lv_dest
    TABLES
      it_tables             = lt_rows
    EXCEPTIONS
      system_failure        = 1 MESSAGE lv_msg
      communication_failure = 2 MESSAGE lv_msg
      OTHERS                = 3.
  CASE sy-subrc.
    WHEN 0.
    WHEN 1. ev_subrc = 8. ev_message = |REMOTE_COUNT: system failure on { lv_dest }: { lv_msg }|.
    WHEN 2. ev_subrc = 8. ev_message = |REMOTE_COUNT: communication failure to { lv_dest }: { lv_msg }|.
    WHEN OTHERS. ev_subrc = 8. ev_message = |REMOTE_COUNT: EM_GET_NUMBER_OF_ENTRIES failed on { lv_dest }, sy-subrc { sy-subrc }|.
  ENDCASE.
  IF ev_subrc <> 0.
    RETURN.
  ENDIF.

  CLEAR ls_row.
  READ TABLE lt_rows INTO ls_row INDEX 1.
  " the function answers -1 for no database table (or no table), -2 / -3 for one it will not count
  IF sy-subrc <> 0 OR ls_row-tabrows = -1.
    ev_subrc = 4. ev_message = |REMOTE_COUNT: table { lv_tab } is not available on { lv_dest } (missing, or no database table)|.
    RETURN.
  ENDIF.
  IF ls_row-tabrows < 0.
    ev_subrc = 4. ev_message = |REMOTE_COUNT: { lv_dest } cannot count table { lv_tab } (answer { ls_row-tabrows })|.
    RETURN.
  ENDIF.
  lv_num = ls_row-tabrows.
  CONDENSE lv_num.
  CONCATENATE '{"destination":"' lv_dest '","table":"' lv_tab '","count":' lv_num ',"counted":true}' INTO ev_result.
  ev_subrc = 0.
  ev_message = 'OK'.
ENDFORM.


*&---------------------------------------------------------------------*
*& Form VIEW_READ - rows of a dictionary view (called by TABLE_READ)
*&---------------------------------------------------------------------*
* A database or projection view is selected by its name. A maintenance or help
* view has no database object: its SELECT is built from the dictionary - the
* base tables (DD26S) joined by the view's join pairs (DD28S) or, without them,
* by the foreign key DD26S names (DD05S); inner join, but a text table joins in
* the logon language and keeps rows without a text; the view's fields (DD27S) and its selection
* conditions. EVERY base table must pass the rules of TABLE_READ (credentials,
* delivery class, customer table / personal data, SE16 authority), else the
* view is refused. The caller's condition names view fields.
* result: rows and count; with count_only {"rows":[],"count":N,"counted":true}
FORM view_read USING iv_view       TYPE tabname
                     iv_class      TYPE dd25l-viewclass
                     iv_condition  TYPE string
                     iv_max        TYPE i
                     iv_count_only TYPE string
                     iv_all        TYPE string
                     iv_check_only TYPE string
                     it_fields     TYPE string_table
               CHANGING ev_subrc TYPE i ev_message TYPE string ev_result TYPE string.

  TYPES: BEGIN OF ty_base,
           tabname    TYPE dd26s-tabname,
           tabpos     TYPE dd26s-tabpos,
           fortabname TYPE dd26s-fortabname,
           forfield   TYPE dd26s-forfield,
           fordir     TYPE dd26s-fordir,
           joined     TYPE abap_bool,
         END OF ty_base,
         BEGIN OF ty_fk,
           primpos  TYPE dd05s-primpos,
           fortable TYPE dd05s-fortable,
           forkey   TYPE dd05s-forkey,
         END OF ty_fk,
         BEGIN OF ty_key,
           position  TYPE dd03l-position,
           fieldname TYPE dd03l-fieldname,
         END OF ty_key,
         BEGIN OF ty_field,
           objpos    TYPE dd27s-objpos,
           viewfield TYPE dd27s-viewfield,
           tabname   TYPE dd27s-tabname,
           fieldname TYPE dd27s-fieldname,
         END OF ty_field,
         BEGIN OF ty_cond,
           position  TYPE dd28s-position,
           tabname   TYPE dd28s-tabname,
           fieldname TYPE dd28s-fieldname,
           negation  TYPE dd28s-negation,
           operator  TYPE dd28s-operator,
           constants TYPE dd28s-constants,
           and_or    TYPE dd28s-and_or,
         END OF ty_cond,
         BEGIN OF ty_client,
           tabname   TYPE dd03l-tabname,
           fieldname TYPE dd03l-fieldname,
         END OF ty_client.

  DATA: lt_base     TYPE STANDARD TABLE OF ty_base,
        ls_base     TYPE ty_base,
        lt_field    TYPE STANDARD TABLE OF ty_field,
        ls_field    TYPE ty_field,
        lt_cond     TYPE STANDARD TABLE OF ty_cond,
        ls_cond     TYPE ty_cond,
        ls_next     TYPE ty_cond,
        ls_right    TYPE ty_cond,
        lt_client   TYPE STANDARD TABLE OF ty_client,
        lt_names    TYPE string_table,
        lt_full     TYPE string_table,
        lt_viewnames TYPE string_table,
        lv_year     TYPE c LENGTH 4,
        lt_fk       TYPE STANDARD TABLE OF ty_fk,
        ls_fk       TYPE ty_fk,
        lt_keys     TYPE STANDARD TABLE OF ty_key,
        ls_key      TYPE ty_key,
        lv_fktab    TYPE dd26s-tabname,
        lv_check    TYPE dd26s-tabname,
        lv_kind     TYPE dd08l-frkart,
        lv_lang     TYPE dd03l-fieldname,
        lv_find     TYPE string,
        lv_outer    TYPE abap_bool,
        lv_next     TYPE i,
        lt_cols     TYPE string_table,
        lv_json     TYPE string,
        lv_subrc    TYPE i,
        lv_msg      TYPE string,
        lv_out      TYPE string,
        lv_name     TYPE string,
        lv_part     TYPE string,
        lv_code     TYPE string,
        lv_upper    TYPE string,
        lv_bad      TYPE abap_bool,
        lv_flag     TYPE c LENGTH 1,
        lv_len      TYPE i,
        lv_pos      TYPE i,
        lv_depth    TYPE i,
        lv_char     TYPE string,
        lv_from     TYPE string,
        lv_on       TYPE string,
        lv_user     TYPE string,
        lv_view     TYPE string,
        lv_where    TYPE string,
        lv_join     TYPE string,
        lv_op       TYPE string,
        lv_value    TYPE string,
        lv_const    TYPE string,
        lv_max      TYPE i,
        lv_index    TYPE i,
        lv_left     TYPE i,
        lv_done     TYPE abap_bool,
        lv_direct   TYPE abap_bool,
        lv_total    TYPE p LENGTH 16 DECIMALS 0,
        lv_rows     TYPE string,
        lv_cnt      TYPE string,
        lv_count    TYPE i,
        lt_comp     TYPE cl_abap_structdescr=>component_table,
        lt_keep     TYPE cl_abap_structdescr=>component_table,
        ls_comp     TYPE abap_componentdescr,
        lo_struct   TYPE REF TO cl_abap_structdescr,
        lo_line     TYPE REF TO cl_abap_structdescr,
        lo_table    TYPE REF TO cl_abap_tabledescr,
        lt_view     TYPE abap_component_view_tab,
        ls_view     TYPE abap_simple_componentdescr,
        lr_data     TYPE REF TO data,
        lx_sql      TYPE REF TO cx_sy_dynamic_osql_error.
  FIELD-SYMBOLS: <lt_data> TYPE STANDARD TABLE,
                 <ls_base> TYPE ty_base.

  ev_result = '{}'.
  SELECT tabname tabpos fortabname forfield fordir FROM dd26s INTO TABLE lt_base
    WHERE viewname = iv_view AND as4local = 'A'.
  SORT lt_base BY tabpos.
  IF lt_base IS INITIAL.
    ev_subrc = 4. ev_message = |TABLE_READ: view { iv_view } has no base table|.
    RETURN.
  ENDIF.
  " each base table under this system's own read rules. The caller's setting goes into the JSON of those checks
  " as 'X' or nothing, never as typed: a longer text there could name another table to be checked instead
  IF iv_all = 'X'.
    lv_flag = 'X'.
  ENDIF.
  LOOP AT lt_base INTO ls_base.
    CONCATENATE '{"table_name":"' ls_base-tabname '","check_only":"X","all_tables":"' lv_flag '"}' INTO lv_json.
    CLEAR: lv_subrc, lv_msg, lv_out.
    PERFORM table_read USING lv_json CHANGING lv_subrc lv_msg lv_out.
    IF lv_subrc <> 0.
      ev_subrc = 4. ev_message = |TABLE_READ: view { iv_view } reads table { ls_base-tabname } - { lv_msg }|.
      RETURN.
    ENDIF.
  ENDLOOP.
  IF iv_check_only = 'X'.
    ev_subrc = 0. ev_message = 'OK'. ev_result = '{"checked":true}'.
    RETURN.
  ENDIF.

  " the condition: no sub-queries, literals closed
  PERFORM condition_code USING iv_condition CHANGING lv_code lv_bad.
  IF lv_bad = abap_true.
    ev_subrc = 4. ev_message = 'TABLE_READ: the condition has an unclosed literal, a comment or a line break'.
    RETURN.
  ENDIF.
  lv_upper = to_upper( lv_code ).
  IF lv_upper CS 'SELECT' OR lv_upper CS ' FROM ' OR lv_upper CS 'JOIN'.
    ev_subrc = 4. ev_message = 'TABLE_READ: sub-queries are not allowed in the condition'.
    RETURN.
  ENDIF.

  " parentheses open and close in order: the view's own conditions are joined to the caller's with AND, and a
  " stray ) ( would step out of them
  lv_len = strlen( lv_code ).
  DO lv_len TIMES.
    lv_pos = sy-index - 1.
    lv_char = substring( val = lv_code off = lv_pos len = 1 ).
    IF lv_char = `(`.
      lv_depth = lv_depth + 1.
    ELSEIF lv_char = `)`.
      lv_depth = lv_depth - 1.
      IF lv_depth < 0.
        EXIT.
      ENDIF.
    ENDIF.
  ENDDO.
  IF lv_depth <> 0.
    ev_subrc = 4. ev_message = 'TABLE_READ: the parentheses of the condition do not match'.
    RETURN.
  ENDIF.

  SELECT objpos viewfield tabname fieldname FROM dd27s INTO TABLE lt_field
    WHERE viewname = iv_view AND as4local = 'A'.
  SORT lt_field BY objpos.
  DELETE lt_field WHERE viewfield CP '.*' OR tabname IS INITIAL OR fieldname IS INITIAL.
  IF lt_field IS INITIAL.
    ev_subrc = 4. ev_message = |TABLE_READ: view { iv_view } has no fields|.
    RETURN.
  ENDIF.
  IF iv_class = 'D' OR iv_class = 'P'.
    lv_direct = abap_true.
  ENDIF.

  " the requested view fields (all when none)
  LOOP AT it_fields INTO lv_name.
    lv_name = to_upper( condense( lv_name ) ).
    READ TABLE lt_field TRANSPORTING NO FIELDS WITH KEY viewfield = lv_name.
    IF sy-subrc <> 0.
      ev_subrc = 4. ev_message = |TABLE_READ: field { lv_name } is not on { iv_view }|.
      RETURN.
    ENDIF.
    APPEND lv_name TO lt_names.
  ENDLOOP.

  IF lv_direct = abap_true.
    lv_from = iv_view.
    lt_cols = lt_names.
    lv_where = iv_condition.
  ELSE.
    " client fields are handled by Open SQL itself: never named in a join or a condition
    LOOP AT lt_base INTO ls_base.
      SELECT tabname fieldname FROM dd03l APPENDING TABLE lt_client
        WHERE tabname = ls_base-tabname AND as4local = 'A' AND datatype = 'CLNT'.
    ENDLOOP.
    SELECT position tabname fieldname negation operator constants and_or FROM dd28s INTO TABLE lt_cond
      WHERE condname = iv_view AND as4local = 'A'.
    SORT lt_cond BY position.

    " the view's selection conditions
    LOOP AT lt_cond INTO ls_cond WHERE negation <> 'JL' AND negation <> 'JR'.
      READ TABLE lt_client TRANSPORTING NO FIELDS WITH KEY tabname = ls_cond-tabname fieldname = ls_cond-fieldname.
      IF sy-subrc = 0.
        CONTINUE.
      ENDIF.
      CASE ls_cond-operator.
        WHEN 'EQ'. lv_op = '='.
        WHEN 'NE'. lv_op = '<>'.
        WHEN 'GT'. lv_op = '>'.
        WHEN 'GE'. lv_op = '>='.
        WHEN 'LT'. lv_op = '<'.
        WHEN 'LE'. lv_op = '<='.
        WHEN 'LK'. lv_op = 'LIKE'.
        WHEN OTHERS.
          ev_subrc = 4. ev_message = |TABLE_READ: view { iv_view } cannot be joined (operator { ls_cond-operator })|.
          RETURN.
      ENDCASE.
      lv_const = ls_cond-constants.
      IF lv_const IS INITIAL.
        lv_value = `''`.
      ELSEIF lv_const CP `'*'` OR lv_const CO '-0123456789'.
        lv_value = lv_const.
      ELSEIF lv_const = 'SY-LANGU' OR lv_const = 'SYST-LANGU'.
        lv_value = |'{ sy-langu }'|.
      ELSEIF lv_const = 'SY-DATUM' OR lv_const = 'SYST-DATUM'.
        lv_value = |'{ sy-datum }'|.
      ELSEIF lv_const = 'SY-DATUM+0(4)' OR lv_const = 'SYST-DATUM+0(4)'.
        lv_year = sy-datum(4).
        lv_value = |'{ lv_year }'|.
      ELSE.
        ev_subrc = 4. ev_message = |TABLE_READ: view { iv_view } cannot be joined (condition value { lv_const })|.
        RETURN.
      ENDIF.
      lv_part = |{ ls_cond-tabname }~{ ls_cond-fieldname } { lv_op } { lv_value }|.
      IF ls_cond-negation = 'NOT'.
        lv_part = |NOT { lv_part }|.
      ENDIF.
      IF lv_view IS INITIAL.
        lv_view = lv_part.
      ELSE.
        lv_view = |{ lv_view } { lv_join } { lv_part }|.
      ENDIF.
      IF ls_cond-and_or = 'OR'.
        lv_join = 'OR'.
      ELSE.
        lv_join = 'AND'.
      ENDIF.
    ENDLOOP.

    " columns as the view names them, and the caller's condition in table~field names
    LOOP AT lt_field INTO ls_field.
      lv_name = ls_field-viewfield.
      APPEND lv_name TO lt_viewnames.
      " 7.31 takes no string template as the source of APPEND: through a variable
      lv_part = |{ ls_field-tabname }~{ ls_field-fieldname }|.
      APPEND lv_part TO lt_full.
      IF lt_names IS NOT INITIAL.
        READ TABLE lt_names TRANSPORTING NO FIELDS WITH KEY table_line = lv_name.
        IF sy-subrc <> 0.
          CONTINUE.
        ENDIF.
      ENDIF.
      lv_part = |{ lv_part } AS { ls_field-viewfield }|.
      APPEND lv_part TO lt_cols.
    ENDLOOP.
    PERFORM view_condition USING iv_condition lt_viewnames lt_full CHANGING lv_user.
    IF lv_user IS INITIAL.
      lv_where = lv_view.
    ELSEIF lv_view IS INITIAL.
      lv_where = lv_user.
    ELSE.
      lv_where = |( { lv_user } ) AND ( { lv_view } )|.
    ENDIF.

    " FROM: the first table, then every other one as soon as a join condition reaches a joined table
    READ TABLE lt_base ASSIGNING <ls_base> INDEX 1.
    lv_from = <ls_base>-tabname.
    <ls_base>-joined = abap_true.
    lv_left = lines( lt_base ) - 1.
    WHILE lv_left > 0.
      lv_done = abap_false.
      LOOP AT lt_base ASSIGNING <ls_base> WHERE joined = abap_false.
        CLEAR lv_on.
        lv_index = 0.
        LOOP AT lt_cond INTO ls_cond.
          lv_index = sy-tabix.
          IF ls_cond-negation <> 'JL'.
            CONTINUE.
          ENDIF.
          lv_next = lv_index + 1.
          READ TABLE lt_cond INTO ls_right INDEX lv_next.
          IF sy-subrc <> 0 OR ls_right-negation <> 'JR'.
            CONTINUE.
          ENDIF.
          " one side is the new table, the other already joined
          IF ls_cond-tabname = <ls_base>-tabname.
            READ TABLE lt_base TRANSPORTING NO FIELDS WITH KEY tabname = ls_right-tabname joined = abap_true.
          ELSEIF ls_right-tabname = <ls_base>-tabname.
            READ TABLE lt_base TRANSPORTING NO FIELDS WITH KEY tabname = ls_cond-tabname joined = abap_true.
          ELSE.
            CONTINUE.
          ENDIF.
          IF sy-subrc <> 0.
            CONTINUE.
          ENDIF.
          READ TABLE lt_client TRANSPORTING NO FIELDS WITH KEY tabname = ls_cond-tabname fieldname = ls_cond-fieldname.
          IF sy-subrc = 0.
            CONTINUE.
          ENDIF.
          IF ls_cond-operator <> 'EQ'.
            ev_subrc = 4. ev_message = |TABLE_READ: view { iv_view } cannot be joined (operator { ls_cond-operator })|.
            RETURN.
          ENDIF.
          lv_part = |{ ls_cond-tabname }~{ ls_cond-fieldname } = { ls_right-tabname }~{ ls_right-fieldname }|.
          IF lv_on IS INITIAL.
            lv_on = lv_part.
          ELSE.
            lv_on = |{ lv_on } AND { lv_part }|.
          ENDIF.
        ENDLOOP.
        " no join pairs (a maintenance or help view): the foreign key DD26S names for this table
        lv_outer = abap_false.
        IF lv_on IS INITIAL AND <ls_base>-forfield IS NOT INITIAL AND <ls_base>-fortabname <> <ls_base>-tabname.
          READ TABLE lt_base TRANSPORTING NO FIELDS WITH KEY tabname = <ls_base>-fortabname joined = abap_true.
          IF sy-subrc = 0.
            " I: the key is on the new table and points at the joined one; E: the other way round
            IF <ls_base>-fordir = 'I'.
              lv_fktab = <ls_base>-tabname.
              lv_check = <ls_base>-fortabname.
            ELSE.
              lv_fktab = <ls_base>-fortabname.
              lv_check = <ls_base>-tabname.
            ENDIF.
            CLEAR: lt_fk, lt_keys.
            SELECT primpos fortable forkey FROM dd05s INTO TABLE lt_fk
              WHERE tabname = lv_fktab AND fieldname = <ls_base>-forfield AND as4local = 'A'.
            SORT lt_fk BY primpos.
            " DD05S-PRIMPOS counts the key fields of the check table
            SELECT position fieldname FROM dd03l INTO TABLE lt_keys
              WHERE tabname = lv_check AND as4local = 'A' AND keyflag = 'X'.
            DELETE lt_keys WHERE fieldname CP '.*'.
            SORT lt_keys BY position.
            LOOP AT lt_fk INTO ls_fk.
              lv_next = ls_fk-primpos.
              READ TABLE lt_keys INTO ls_key INDEX lv_next.
              IF sy-subrc <> 0.
                CONTINUE.
              ENDIF.
              READ TABLE lt_client TRANSPORTING NO FIELDS WITH KEY tabname = lv_check fieldname = ls_key-fieldname.
              IF sy-subrc = 0.
                CONTINUE.
              ENDIF.
              IF ls_fk-fortable IS INITIAL AND ls_fk-forkey CP `'*'`.
                lv_part = |{ lv_check }~{ ls_key-fieldname } = { ls_fk-forkey }|.
              ELSEIF ls_fk-fortable IS INITIAL OR ls_fk-fortable = '*'.
                CONTINUE.
              ELSE.
                IF ls_fk-fortable <> <ls_base>-tabname.
                  READ TABLE lt_base TRANSPORTING NO FIELDS WITH KEY tabname = ls_fk-fortable joined = abap_true.
                  IF sy-subrc <> 0.
                    CLEAR lv_on.
                    EXIT.
                  ENDIF.
                ENDIF.
                lv_part = |{ lv_check }~{ ls_key-fieldname } = { ls_fk-fortable }~{ ls_fk-forkey }|.
              ENDIF.
              IF lv_on IS INITIAL.
                lv_on = lv_part.
              ELSE.
                lv_on = |{ lv_on } AND { lv_part }|.
              ENDIF.
            ENDLOOP.
            " a text table: the logon language only, and a row without a text stays (unless the condition names it)
            IF lv_on IS NOT INITIAL AND <ls_base>-fordir = 'I'.
              CLEAR lv_kind.
              SELECT SINGLE frkart FROM dd08l INTO lv_kind
                WHERE tabname = lv_fktab AND fieldname = <ls_base>-forfield AND as4local = 'A' AND as4vers = '0000'.
              IF lv_kind = 'TEXT'.
                SELECT SINGLE fieldname FROM dd03l INTO lv_lang
                  WHERE tabname = <ls_base>-tabname AND as4local = 'A' AND as4vers = '0000'
                    AND keyflag = 'X' AND datatype = 'LANG'.
                IF sy-subrc = 0.
                  lv_on = |{ lv_on } AND { <ls_base>-tabname }~{ lv_lang } = '{ sy-langu }'|.
                  lv_find = |{ <ls_base>-tabname }~|.
                  IF lv_where NS lv_find.
                    lv_outer = abap_true.
                  ENDIF.
                ENDIF.
              ENDIF.
            ENDIF.
          ENDIF.
        ENDIF.
        IF lv_on IS NOT INITIAL.
          IF lv_outer = abap_true.
            lv_from = |{ lv_from } LEFT OUTER JOIN { <ls_base>-tabname } ON { lv_on }|.
          ELSE.
            lv_from = |{ lv_from } INNER JOIN { <ls_base>-tabname } ON { lv_on }|.
          ENDIF.
          <ls_base>-joined = abap_true.
          lv_left = lv_left - 1.
          lv_done = abap_true.
          EXIT.
        ENDIF.
      ENDLOOP.
      IF lv_done = abap_false.
        ev_subrc = 4. ev_message = |TABLE_READ: view { iv_view } cannot be joined (no join condition)|.
        RETURN.
      ENDIF.
    ENDWHILE.
  ENDIF.

  IF iv_count_only = 'X'.
    TRY.
        SELECT COUNT(*) FROM (lv_from) INTO lv_total
          WHERE (lv_where).
      CATCH cx_sy_dynamic_osql_error INTO lx_sql.
        ev_subrc = 8. ev_message = lx_sql->get_text( ).
        RETURN.
    ENDTRY.
    lv_cnt = lv_total.
    CONDENSE lv_cnt.
    CONCATENATE '{"rows":[],"count":' lv_cnt ',"counted":true}' INTO ev_result.
    ev_subrc = 0.
    ev_message = 'OK'.
    RETURN.
  ENDIF.

  lv_max = iv_max.
  IF lv_max <= 0. lv_max = 500. ENDIF.
  IF lv_max > 5000. lv_max = 5000. ENDIF.

  " the result line: the view's own type, the requested fields only
  lo_struct ?= cl_abap_typedescr=>describe_by_name( iv_view ).
  lt_view = lo_struct->get_included_view( ).
  LOOP AT lt_view INTO ls_view.
    CLEAR ls_comp.
    ls_comp-name = ls_view-name.
    ls_comp-type = ls_view-type.
    APPEND ls_comp TO lt_comp.
  ENDLOOP.
  IF lt_names IS INITIAL.
    lt_keep = lt_comp.
  ELSE.
    LOOP AT lt_names INTO lv_name.
      READ TABLE lt_comp INTO ls_comp WITH KEY name = lv_name.
      IF sy-subrc = 0.
        APPEND ls_comp TO lt_keep.
      ENDIF.
    ENDLOOP.
  ENDIF.
  lo_line  = cl_abap_structdescr=>create( p_components = lt_keep ).
  lo_table = cl_abap_tabledescr=>create( p_line_type = lo_line ).
  CREATE DATA lr_data TYPE HANDLE lo_table.
  ASSIGN lr_data->* TO <lt_data>.

  TRY.
      IF lt_cols IS INITIAL.
        SELECT * FROM (lv_from) UP TO lv_max ROWS
          INTO CORRESPONDING FIELDS OF TABLE <lt_data>
          WHERE (lv_where).
      ELSE.
        SELECT (lt_cols) FROM (lv_from) UP TO lv_max ROWS
          INTO CORRESPONDING FIELDS OF TABLE <lt_data>
          WHERE (lv_where).
      ENDIF.
    CATCH cx_sy_dynamic_osql_error INTO lx_sql.
      ev_subrc = 8. ev_message = lx_sql->get_text( ).
      RETURN.
  ENDTRY.

  lv_rows = /ui2/cl_json=>serialize( data = <lt_data> ).
  lv_count = lines( <lt_data> ).
  lv_cnt = lv_count.
  CONDENSE lv_cnt.
  CONCATENATE '{"rows":' lv_rows ',"count":' lv_cnt '}' INTO ev_result.
  ev_subrc = 0.
  ev_message = 'OK'.
ENDFORM.


*&---------------------------------------------------------------------*
*& Form VIEW_CONDITION - view field names of a condition as table~field
*&---------------------------------------------------------------------*
* Words outside quoted values that name a view field are replaced; the literals
* stay as typed.
FORM view_condition USING iv_text TYPE string
                          it_names TYPE string_table
                          it_full  TYPE string_table
                    CHANGING cv_text TYPE string.
  DATA: lv_len   TYPE i,
        lv_off   TYPE i,
        lv_ch    TYPE string,
        lv_word  TYPE string,
        lv_upper TYPE string,
        lv_full  TYPE string,
        lv_quote TYPE string,
        lv_chars TYPE string,
        lv_sq    TYPE string,
        lv_bq    TYPE string,
        lv_index TYPE i.

  CLEAR cv_text.
  lv_chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_/'.
  lv_sq = `'`.
  lv_bq = '`'.
  lv_len = strlen( iv_text ).
  WHILE lv_off <= lv_len.
    CLEAR lv_ch.
    IF lv_off < lv_len.
      lv_ch = substring( val = iv_text off = lv_off len = 1 ).
    ENDIF.
    IF lv_quote IS INITIAL AND lv_off < lv_len AND lv_ch CO lv_chars.
      lv_word = lv_word && lv_ch.
    ELSE.
      IF lv_word IS NOT INITIAL.
        lv_upper = to_upper( lv_word ).
        READ TABLE it_names TRANSPORTING NO FIELDS WITH KEY table_line = lv_upper.
        IF sy-subrc = 0.
          lv_index = sy-tabix.
          READ TABLE it_full INTO lv_full INDEX lv_index.
          cv_text = cv_text && lv_full.
        ELSE.
          cv_text = cv_text && lv_word.
        ENDIF.
        CLEAR lv_word.
      ENDIF.
      IF lv_off < lv_len.
        cv_text = cv_text && lv_ch.
        IF lv_quote IS INITIAL.
          IF lv_ch = lv_sq OR lv_ch = lv_bq.
            lv_quote = lv_ch.
          ENDIF.
        ELSEIF lv_ch = lv_quote.
          CLEAR lv_quote.
        ENDIF.
      ENDIF.
    ENDIF.
    lv_off = lv_off + 1.
  ENDWHILE.
ENDFORM.

*&---------------------------------------------------------------------*
*& Form CTS_MANAGE - create / change a transport request (ZMCP_CTS_MANAGE)
*&---------------------------------------------------------------------*
FORM cts_manage USING iv_params TYPE string CHANGING ev_subrc TYPE i ev_message TYPE string ev_result TYPE string.
  DATA: BEGIN OF ls_input,
          action TYPE string,
        END OF ls_input.
  DATA lv_subrc TYPE sysubrc.

  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_input ).
  CALL FUNCTION 'ZMCP_CTS_MANAGE'
    EXPORTING iv_action  = ls_input-action
              iv_params  = iv_params
    IMPORTING ev_subrc   = lv_subrc
              ev_message = ev_message
              ev_result  = ev_result.
  ev_subrc = lv_subrc.
  IF ev_result IS INITIAL. ev_result = '{}'. ENDIF.
ENDFORM.


*&---------------------------------------------------------------------*
*& Form SOURCE_ACCESS - read / search ABAP source (ZMCP_ADT_SOURCE)
*&---------------------------------------------------------------------*
FORM source_access USING iv_params TYPE string CHANGING ev_subrc TYPE i ev_message TYPE string ev_result TYPE string.
  CALL FUNCTION 'ZMCP_ADT_SOURCE'
    EXPORTING iv_action  = ``
              iv_params  = iv_params
    IMPORTING ev_subrc   = ev_subrc
              ev_message = ev_message
              ev_result  = ev_result.
  IF ev_result IS INITIAL. ev_result = '{}'. ENDIF.
ENDFORM.
