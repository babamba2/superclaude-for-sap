FUNCTION zmcp_adt_dispatch
  IMPORTING
    VALUE(iv_action) TYPE string
    VALUE(iv_params) TYPE string
  EXPORTING
    VALUE(ev_subrc)   TYPE i
    VALUE(ev_message) TYPE string
    VALUE(ev_result)  TYPE string.

* ZMCP_ADT_DISPATCH - JSON-based dispatcher for Screen/GUI Status operations
* Called via SOAP RFC from mcp-abap-adt MCP server.
*
* Inline FUNCTION signature: the ADT REST API used by the installer
* rejects the `*"Local Interface:` comment block.
* Screen and GUI status FM interfaces are the same as on ECC 7.40:
*   RPY_DYNPRO_INSERT / READ - CONTAINERS TYPE DYCATT_TAB,
*     FIELDS_TO_CONTAINERS TYPE DYFATC_TAB, FLOW_LOGIC TYPE RPY_DYFLOW
*     (RPY_DYFIELD does not exist).
*   RS_CUA_INTERNAL_FETCH / WRITE - TIT typed RSMPE_TITT; WRITE needs
*     the mandatory TR_KEY (TRKEY).
*
* Supported actions:
*   DYNPRO_INSERT  - Create screen (RPY_DYNPRO_INSERT)
*   DYNPRO_READ    - Read screen (RPY_DYNPRO_READ)
*   DYNPRO_DELETE  - Delete screen (RS_SCRP_DELETE)
*   Both screen writes take `transport` and record LIMU DYNP on it first
*   (FORM dynpro_corr), so no transport dialog opens in the RFC session.
*   TEXTPOOL_CORR  - Record LIMU REPT <program> on `transport` before
*                    ZMCP_ADT_TEXTPOOL writes the text pool (INSERT TEXTPOOL
*                    never records anything itself) (FORM textpool_corr)
*   CUA_FETCH      - Read GUI status (RS_CUA_INTERNAL_FETCH)
*   CUA_WRITE      - Write GUI status (RS_CUA_INTERNAL_WRITE)
*   CUA_DELETE     - Delete GUI status (RS_CUA_DELETE)

* BIZ_EXECUTE    - business action, forwards to ZMCP_BIZ_EXECUTE (FORM biz_execute)
* FM_PROXY       - calls an allow-listed helper FM that is not remote-enabled,
*                  for RFC clients (NCo backend) (FORM fm_proxy)
* REMOTE_READ    - read-only rows of one table in another system through an
*                  SM59 ABAP destination with RFC_READ_TABLE (FORM remote_read)
*   REMOTE_COUNT   — rows of one table in another system through an SM59
*                  destination (EM_GET_NUMBER_OF_ENTRIES) (FORM remote_count)
* MSAG_UPDATE    - add / change / delete messages of a Z/Y message class,
*                  forwards to ZMCP_MSAG_UPDATE (FORM msag_update)
* VARIANT_CREATE - save a selection screen variant of a customer report
*                  (RS_CREATE_VARIANT); the report is not run
* REMOTE_JOBLOG  - log lines of one background job in another system through an
*                  SM59 ABAP destination (/SDF/CCM_AGS_CC_GET_JOBLOG, ST-PI)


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
        WHEN 'REMOTE_JOBLOG'.
          PERFORM remote_joblog USING iv_params
                                CHANGING ev_subrc ev_message ev_result.
        WHEN 'VARIANT_CREATE'.
          PERFORM variant_create USING iv_params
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
*& Form DYNPRO_INSERT
*&---------------------------------------------------------------------*
* params: program, dynpro, dynpro_data (JSON string, the shape
*         DYNPRO_READ returns: HEADER / CONTAINERS / FIELDS_TO_CONTAINERS /
*         FLOW_LOGIC = [{LINE}]).
* RPY_DYNPRO_INSERT interface (ECC 7.40 and S/4HANA):
*   HEADER LIKE RPY_DYHEAD, CONTAINERS TYPE DYCATT_TAB,
*   FIELDS_TO_CONTAINERS TYPE DYFATC_TAB, FLOW_LOGIC LIKE RPY_DYFLOW
*   (one component LINE CHAR 72) - all mandatory; PARAMS optional.
* SUPPRESS_EXIST_CHECKS = 'X', so an existing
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
*& Form CUA_FETCH
*&---------------------------------------------------------------------*
FORM cua_fetch USING iv_params TYPE string
               CHANGING ev_subrc TYPE i
                        ev_message TYPE string
                        ev_result TYPE string.

  DATA: BEGIN OF ls_input,
          program TYPE string,
          language TYPE string,
        END OF ls_input.

  /ui2/cl_json=>deserialize(
    EXPORTING json = iv_params
    CHANGING  data = ls_input ).

  DATA: ls_adm    TYPE rsmpe_adm,
        lt_sta    TYPE TABLE OF rsmpe_stat,
        lt_fun    TYPE TABLE OF rsmpe_funt,
        lt_men    TYPE TABLE OF rsmpe_men,
        lt_mtx    TYPE TABLE OF rsmpe_mnlt,
        lt_act    TYPE TABLE OF rsmpe_act,
        lt_but    TYPE TABLE OF rsmpe_but,
        lt_pfk    TYPE TABLE OF rsmpe_pfk,
        lt_set    TYPE TABLE OF rsmpe_staf,
        lt_doc    TYPE TABLE OF rsmpe_atrt,
        lt_tit    TYPE TABLE OF rsmpe_titt,
        lt_biv    TYPE TABLE OF rsmpe_buts.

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
            men TYPE TABLE OF rsmpe_men WITH DEFAULT KEY,
            mtx TYPE TABLE OF rsmpe_mnlt WITH DEFAULT KEY,
            act TYPE TABLE OF rsmpe_act WITH DEFAULT KEY,
            but TYPE TABLE OF rsmpe_but WITH DEFAULT KEY,
            pfk TYPE TABLE OF rsmpe_pfk WITH DEFAULT KEY,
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
    ev_result = /ui2/cl_json=>serialize( data = ls_result ).
    ev_message = 'OK'.
  ENDIF.

ENDFORM.


*&---------------------------------------------------------------------*
*& Form CUA_WRITE
*&---------------------------------------------------------------------*
FORM cua_write USING iv_params TYPE string
               CHANGING ev_subrc TYPE i
                        ev_message TYPE string
                        ev_result TYPE string.

  DATA: BEGIN OF ls_input,
          program  TYPE string,
          language TYPE string,
          cua_data TYPE string,
        END OF ls_input.

  /ui2/cl_json=>deserialize(
    EXPORTING json = iv_params
    CHANGING  data = ls_input ).

* Deserialize CUA data from JSON
  DATA: BEGIN OF ls_cua,
          adm TYPE rsmpe_adm,
          sta TYPE TABLE OF rsmpe_stat WITH DEFAULT KEY,
          fun TYPE TABLE OF rsmpe_funt WITH DEFAULT KEY,
          men TYPE TABLE OF rsmpe_men WITH DEFAULT KEY,
          mtx TYPE TABLE OF rsmpe_mnlt WITH DEFAULT KEY,
          act TYPE TABLE OF rsmpe_act WITH DEFAULT KEY,
          but TYPE TABLE OF rsmpe_but WITH DEFAULT KEY,
          pfk TYPE TABLE OF rsmpe_pfk WITH DEFAULT KEY,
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

  " TR_KEY (LIKE TRKEY) is a mandatory IMPORTING parameter of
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
      program   = lv_prog
      language  = lv_lang
      tr_key    = ls_tr_key
      adm       = ls_cua-adm
      state     = 'A'
    TABLES
      sta       = ls_cua-sta
      fun       = ls_cua-fun
      men       = ls_cua-men
      mtx       = ls_cua-mtx
      act       = ls_cua-act
      but       = ls_cua-but
      pfk       = ls_cua-pfk
      set       = ls_cua-set
      doc       = ls_cua-doc
      tit       = ls_cua-tit
      biv       = ls_cua-biv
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
    ev_result = '{"written":true}'.
  ENDIF.

ENDFORM.


*&---------------------------------------------------------------------*
*& Form CUA_DELETE
*&---------------------------------------------------------------------*
FORM cua_delete USING iv_params TYPE string
                CHANGING ev_subrc TYPE i
                         ev_message TYPE string
                         ev_result TYPE string.

  DATA: BEGIN OF ls_input,
          program TYPE string,
          status  TYPE string,
        END OF ls_input.

  /ui2/cl_json=>deserialize(
    EXPORTING json = iv_params
    CHANGING  data = ls_input ).

  CALL FUNCTION 'RS_CUA_DELETE'
    EXPORTING
      report     = CONV syrepid( to_upper( ls_input-program ) )
    EXCEPTIONS
      not_found  = 1
      OTHERS     = 2.

  ev_subrc = sy-subrc.
  IF sy-subrc <> 0.
    ev_message = |RS_CUA_DELETE failed (sy-subrc={ sy-subrc })|.
  ELSE.
    ev_message = |CUA deleted for { ls_input-program }|.
    ev_result = '{"deleted":true}'.
  ENDIF.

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
  DATA lv_first TYPE string.
  TYPES ty_names TYPE STANDARD TABLE OF string WITH DEFAULT KEY.
  DATA: BEGIN OF ls_input,
          destination TYPE string,
          table_name  TYPE string,
          field_list  TYPE ty_names,
          options     TYPE ty_names,
          max_rows    TYPE i,
          skip_rows   TYPE i,
          " 'X': the user's profile setting lets HR data be read (MCP_HR_DATA=allow)
          allow_hr    TYPE string,
        END OF ls_input.
  DATA lv_why TYPE string.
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
  DATA: lt_fld_in TYPE STANDARD TABLE OF rfc_db_fld,
        lv_rc     TYPE i,
        lv_typed  TYPE abap_bool.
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
  IF lv_tab CP 'RFCDES*' OR lv_tab = 'RSECTAB' OR lv_tab = 'RSECACTB'
     OR lv_tab CP 'USR*' OR lv_tab CP 'UST*' OR lv_tab CP 'USH*' OR lv_tab CP 'AGR_*'
     OR lv_tab CP 'SSF_PSE*' OR lv_tab CP 'STRUST*' OR lv_tab CP 'SNC*'
     OR lv_tab CP 'TRUSTED*' OR lv_tab CP 'RSAU*'.
    ev_subrc = 4. ev_message = |REMOTE_READ: table { lv_tab } is not allowed|. ev_result = '{}'.
    RETURN.
  ENDIF.
  " HR data stays closed on the other system too; a view is judged by its tables
  PERFORM remote_table_check USING lv_tab ls_input-allow_hr CHANGING lv_why.
  IF lv_why IS NOT INITIAL.
    ev_subrc = 4. ev_message = |REMOTE_READ: table { lv_tab } { lv_why } and is not readable|. ev_result = '{}'.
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

  " The newer RFC_READ_TABLE (CL_RFC_READ_TABLE) refuses ROWSKIPS without
  " GET_SORTED. An older one may not know the parameter: when the paged call
  " breaks, it is repeated without it.
  lt_fld_in = lt_fld.
  IF lv_skip > 0.
    CALL FUNCTION 'RFC_READ_TABLE'
      DESTINATION lv_dest
      EXPORTING
        query_table           = lv_tab
        rowcount              = lv_max
        rowskips              = lv_skip
        get_sorted            = abap_true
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
    lv_rc = sy-subrc.
  ENDIF.
  IF lv_skip = 0 OR lv_rc = 7.
    lv_first = lv_msg.
    lt_fld = lt_fld_in.
    CLEAR: lt_dat, lv_msg.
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
    lv_rc = sy-subrc.
  ENDIF.
  CASE lv_rc.
    WHEN 0.
    WHEN 1. ev_subrc = 4. ev_message = |REMOTE_READ: table { lv_tab } is not available on { lv_dest }|.
    WHEN 2. ev_subrc = 4. ev_message = |REMOTE_READ: { lv_tab } has no database table on { lv_dest }, or a requested field does not exist there - check the field names|.
    WHEN 3.
      ev_subrc = 4. ev_message = 'REMOTE_READ: the WHERE condition is not valid'.
      IF lv_skip MOD lv_max <> 0.
        ev_message = |REMOTE_READ: skip_rows must be a multiple of max_rows on { lv_dest }, or the WHERE condition is not valid|.
      ENDIF.
    WHEN 4. ev_subrc = 4. ev_message = |REMOTE_READ: a requested field is not on { lv_tab }|.
    WHEN 5. ev_subrc = 4. ev_message = |REMOTE_READ: the RFC user of { lv_dest } may not read { lv_tab } (S_TABU_DIS)|.
    WHEN 6. ev_subrc = 4. ev_message = |REMOTE_READ: a row is longer than { lc_data_width } characters - choose fewer fields|.
    WHEN 7. ev_subrc = 8. ev_message = |REMOTE_READ: system failure on { lv_dest }: { lv_msg }|.
    WHEN 8. ev_subrc = 8. ev_message = |REMOTE_READ: communication failure to { lv_dest }: { lv_msg }|.
    WHEN OTHERS. ev_subrc = 8. ev_message = |REMOTE_READ: RFC_READ_TABLE failed, sy-subrc { lv_rc }|.
  ENDCASE.
  IF ev_subrc <> 0 AND lv_first IS NOT INITIAL.
    ev_message = |{ ev_message } (the sorted read before it: { lv_first })|.
  ENDIF.
  " The newer RFC_READ_TABLE does not raise every refusal (messages TB 105,
  " SLDW 007): the call looks fine, but no field comes back with its type.
  IF ev_subrc = 0 AND lt_dat IS INITIAL.
    LOOP AT lt_fld INTO ls_fld.
      IF ls_fld-type IS NOT INITIAL.
        lv_typed = abap_true.
      ENDIF.
    ENDLOOP.
    IF lv_typed = abap_false.
      ev_subrc = 4.
      ev_message = |REMOTE_READ: { lv_dest } refused { lv_tab } without a reason - the RFC user may not read it there (table authority, or the allow lists RFC_READ_TABLE_* in SLDW)|.
    ENDIF.
  ENDIF.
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
  REPLACE ALL OCCURRENCES OF REGEX '[[:cntrl:]]' IN cv_text WITH ` `.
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
          " 'X': the user's profile setting lets HR data be read (MCP_HR_DATA=allow)
          allow_hr    TYPE string,
        END OF ls_input.
  DATA lv_why TYPE string.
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
  IF lv_tab CP 'RFCDES*' OR lv_tab = 'RSECTAB' OR lv_tab = 'RSECACTB'
     OR lv_tab CP 'USR*' OR lv_tab CP 'UST*' OR lv_tab CP 'USH*' OR lv_tab CP 'AGR_*'
     OR lv_tab CP 'SSF_PSE*' OR lv_tab CP 'STRUST*' OR lv_tab CP 'SNC*'
     OR lv_tab CP 'TRUSTED*' OR lv_tab CP 'RSAU*'.
    ev_subrc = 4. ev_message = |REMOTE_COUNT: table { lv_tab } is not allowed|.
    RETURN.
  ENDIF.
  " HR data stays closed on the other system too; a view is judged by its tables
  PERFORM remote_table_check USING lv_tab ls_input-allow_hr CHANGING lv_why.
  IF lv_why IS NOT INITIAL.
    ev_subrc = 4. ev_message = |REMOTE_COUNT: table { lv_tab } { lv_why } and is not readable|. ev_result = '{}'.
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
*& Form REMOTE_JOBLOG - job log of one background job in another system
*&---------------------------------------------------------------------*
* Reads the log lines of ONE background job in another SAP system through an
* SM59 ABAP destination with the read-only function
* /SDF/CCM_AGS_CC_GET_JOBLOG (add-on ST-PI, calls BP_JOBLOG_READ there).
* No fallback to the XBP interface: that one writes logon records there.
* Before the log is read, the steps of the job (TBTCP there) are looked at:
*   - a job with an HR program is refused (FORM joblog_program_hr); a job
*     whose steps cannot be read is refused too, as it cannot be checked
*   - the user IDs of its steps are replaced by *** in the log texts, like
*     the user ID of the message "Step ... started" (00 550)
* The message variables and RABAXKEY are never returned.
* Needs there: S_RFC for the function and for RFC_READ_TABLE, S_ADMI_FCD
* with ST0R, table authority for TBTCP.
* params: destination, jobname, jobcount (exact values), max_lines
* result: {"destination","jobname","jobcount","count","truncated",
*          "lines":[{"date","time","msgtype","msgid","msgno","text"}]}
FORM remote_joblog USING iv_params TYPE string CHANGING ev_subrc TYPE i ev_message TYPE string ev_result TYPE string.
  DATA: BEGIN OF ls_input,
          destination TYPE string,
          jobname     TYPE string,
          jobcount    TYPE string,
          max_lines   TYPE i,
          " 'X': the user's profile setting lets HR data be read (MCP_HR_DATA=allow)
          allow_hr    TYPE string,
        END OF ls_input.
  DATA: lv_name     TYPE string,
        lv_count    TYPE string.
  DATA: lv_dest     TYPE rfcdest,
        lv_rfctype  TYPE rfcdes-rfctype,
        lv_jobname  TYPE tbtcjob-jobname,
        lv_jobcount TYPE tbtcjob-jobcount,
        lv_max      TYPE i,
        lv_total    TYPE i,
        lv_off      TYPE i,
        lv_len      TYPE i,
        lv_rc       TYPE i,
        lv_msg(255) TYPE c,
        lv_quoted   TYPE string,
        lv_why      TYPE string,
        lv_text     TYPE string,
        lv_line     TYPE string,
        lv_sep      TYPE string,
        lv_num      TYPE string,
        lv_cut      TYPE string,
        lv_regex    TYPE string,
        lv_user     TYPE string,
        lv_prog     TYPE trdir-name,
        lv_typed    TYPE abap_bool,
        lt_user     TYPE STANDARD TABLE OF string,
        lt_opt      TYPE STANDARD TABLE OF rfc_db_opt,
        ls_opt      TYPE rfc_db_opt,
        lt_fld      TYPE STANDARD TABLE OF rfc_db_fld,
        ls_fld      TYPE rfc_db_fld,
        lt_dat      TYPE STANDARD TABLE OF tab512,
        ls_dat      TYPE tab512,
        lt_log      TYPE STANDARD TABLE OF tbtc5,
        ls_log      TYPE tbtc5,
        lt_json     TYPE STANDARD TABLE OF string.
  CONSTANTS: lc_abap_conn    TYPE rfcdes-rfctype VALUE '3',
             lc_default_rows TYPE i VALUE 500,
             lc_max_rows     TYPE i VALUE 5000,
             lc_name_len     TYPE i VALUE 32,
             lc_count_len    TYPE i VALUE 8.

  ev_result = '{}'.
  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_input ).
  lv_dest  = condense( ls_input-destination ).
  lv_name  = condense( val = ls_input-jobname from = `` ).
  lv_count = condense( val = ls_input-jobcount from = `` ).
  lv_max   = ls_input-max_lines.
  IF lv_dest IS INITIAL.
    ev_subrc = 4. ev_message = 'REMOTE_JOBLOG: destination is required'.
    RETURN.
  ENDIF.
  SELECT SINGLE rfctype FROM rfcdes INTO lv_rfctype WHERE rfcdest = lv_dest.
  IF sy-subrc <> 0.
    ev_subrc = 4. ev_message = |REMOTE_JOBLOG: destination { lv_dest } is not defined in SM59|.
    RETURN.
  ENDIF.
  IF lv_rfctype <> lc_abap_conn.
    ev_subrc = 4. ev_message = |REMOTE_JOBLOG: destination { lv_dest } is not an ABAP connection (type { lv_rfctype })|.
    RETURN.
  ENDIF.

  " Exactly one job: both keys, no wildcard, nothing cut off
  IF lv_name IS INITIAL OR lv_count IS INITIAL.
    ev_subrc = 4. ev_message = 'REMOTE_JOBLOG: jobname and jobcount are required'.
    RETURN.
  ENDIF.
  IF lv_name CA '*%' OR lv_count CA '*%'.
    ev_subrc = 4. ev_message = 'REMOTE_JOBLOG: jobname and jobcount must be exact values, no wildcards'.
    RETURN.
  ENDIF.
  IF strlen( lv_name ) > lc_name_len OR strlen( lv_count ) > lc_count_len.
    ev_subrc = 4. ev_message = |REMOTE_JOBLOG: jobname has at most { lc_name_len } and jobcount at most { lc_count_len } characters|.
    RETURN.
  ENDIF.
  lv_jobname  = lv_name.
  lv_jobcount = lv_count.
  IF lv_max <= 0. lv_max = lc_default_rows. ENDIF.
  IF lv_max > lc_max_rows. lv_max = lc_max_rows. ENDIF.

  " The steps of the job in the other system: programs (HR check) and users (masking)
  lv_quoted = lv_jobname.
  REPLACE ALL OCCURRENCES OF `'` IN lv_quoted WITH `''`.
  CONCATENATE `JOBNAME = '` lv_quoted `'` INTO ls_opt-text.
  APPEND ls_opt TO lt_opt.
  lv_quoted = lv_jobcount.
  REPLACE ALL OCCURRENCES OF `'` IN lv_quoted WITH `''`.
  CONCATENATE `AND JOBCOUNT = '` lv_quoted `'` INTO ls_opt-text.
  APPEND ls_opt TO lt_opt.
  ls_fld-fieldname = 'PROGNAME'.
  APPEND ls_fld TO lt_fld.
  ls_fld-fieldname = 'AUTHCKNAM'.
  APPEND ls_fld TO lt_fld.
  ls_fld-fieldname = 'SDLUNAME'.
  APPEND ls_fld TO lt_fld.
  CALL FUNCTION 'RFC_READ_TABLE'
    DESTINATION lv_dest
    EXPORTING
      query_table           = 'TBTCP'
      rowcount              = lc_max_rows
    TABLES
      options               = lt_opt
      fields                = lt_fld
      data                  = lt_dat
    EXCEPTIONS
      system_failure        = 1 MESSAGE lv_msg
      communication_failure = 2 MESSAGE lv_msg
      OTHERS                = 3.
  lv_rc = sy-subrc.
  IF lv_rc = 1 OR lv_rc = 2.
    ev_subrc = 8. ev_message = |REMOTE_JOBLOG: { lv_dest } did not answer: { lv_msg }|.
    RETURN.
  ENDIF.
  " a newer RFC_READ_TABLE can swallow a missing authority: the field list then comes back without types
  LOOP AT lt_fld INTO ls_fld.
    IF ls_fld-type IS NOT INITIAL.
      lv_typed = abap_true.
    ENDIF.
  ENDLOOP.
  IF lv_rc <> 0 OR lv_typed = abap_false.
    ev_subrc = 4.
    ev_message = |REMOTE_JOBLOG: the job steps (table TBTCP) cannot be read on { lv_dest }, so the job cannot be checked for HR programs - its log is not read|.
    RETURN.
  ENDIF.
  IF lt_dat IS INITIAL.
    ev_subrc = 4. ev_message = |REMOTE_JOBLOG: job { lv_jobname } / { lv_jobcount } does not exist on { lv_dest }|.
    RETURN.
  ENDIF.
  LOOP AT lt_dat INTO ls_dat.
    LOOP AT lt_fld INTO ls_fld.
      lv_off = ls_fld-offset.
      lv_len = ls_fld-length.
      lv_text = ls_dat-wa+lv_off(lv_len).
      CONDENSE lv_text.
      IF lv_text IS INITIAL.
        CONTINUE.
      ENDIF.
      IF ls_fld-fieldname = 'PROGNAME'.
        lv_prog = lv_text.
        CLEAR lv_why.
        IF ls_input-allow_hr <> 'X'.
          PERFORM joblog_program_hr USING lv_prog CHANGING lv_why.
        ENDIF.
        IF lv_why IS NOT INITIAL.
          ev_subrc = 4. ev_message = |REMOTE_JOBLOG: program { lv_prog } of this job { lv_why } - its log is not read|.
          RETURN.
        ENDIF.
      ELSE.
        APPEND lv_text TO lt_user.
      ENDIF.
    ENDLOOP.
  ENDLOOP.

  CALL FUNCTION '/SDF/CCM_AGS_CC_GET_JOBLOG'
    DESTINATION lv_dest
    EXPORTING
      jobname                = lv_jobname
      jobcount               = lv_jobcount
    TABLES
      joblogtbl              = lt_log
    EXCEPTIONS
      authority_check_failed = 1
      cant_read_joblog       = 2
      jobcount_missing       = 3
      joblog_does_not_exist  = 4
      joblog_is_empty        = 5
      joblog_name_missing    = 6
      jobname_missing        = 7
      job_does_not_exist     = 8
      system_failure         = 9 MESSAGE lv_msg
      communication_failure  = 10 MESSAGE lv_msg
      OTHERS                 = 11.
  lv_rc = sy-subrc.
  CASE lv_rc.
    WHEN 0.
    WHEN 1. ev_subrc = 4. ev_message = |REMOTE_JOBLOG: the RFC user of { lv_dest } may not read job logs (authorization S_ADMI_FCD, value ST0R)|.
    WHEN 2. ev_subrc = 4. ev_message = |REMOTE_JOBLOG: { lv_dest } cannot read the log of this job (CANT_READ_JOBLOG)|.
    WHEN 4. ev_subrc = 4. ev_message = |REMOTE_JOBLOG: the log of this job does not exist on { lv_dest } (deleted, or the job has not run)|.
    WHEN 5. ev_subrc = 4. ev_message = |REMOTE_JOBLOG: the log of this job is empty on { lv_dest }|.
    WHEN 3 OR 6 OR 7. ev_subrc = 4. ev_message = |REMOTE_JOBLOG: { lv_dest } misses the job name, job count or log name (exception { lv_rc })|.
    WHEN 8. ev_subrc = 4. ev_message = |REMOTE_JOBLOG: job { lv_jobname } / { lv_jobcount } does not exist on { lv_dest }|.
    WHEN 9.
      " the text is in the language of the other system, so both causes are named instead of guessed
      ev_subrc = 8.
      ev_message = |REMOTE_JOBLOG: system failure on { lv_dest }: { lv_msg }|.
      IF lv_msg CS 'CCM_AGS_CC_GET_JOBLOG'.
        ev_message = |{ ev_message } - if the function is not found, the add-on ST-PI is missing there; else the RFC user needs S_RFC for it|.
      ENDIF.
    WHEN 10. ev_subrc = 8. ev_message = |REMOTE_JOBLOG: communication failure to { lv_dest }: { lv_msg }|.
    WHEN OTHERS. ev_subrc = 8. ev_message = |REMOTE_JOBLOG: the job log function failed on { lv_dest }, sy-subrc { lv_rc }|.
  ENDCASE.
  IF ev_subrc <> 0.
    RETURN.
  ENDIF.
  " the function does not pass on every error of BP_JOBLOG_READ: no line is not a success
  lv_total = lines( lt_log ).
  IF lv_total = 0.
    ev_subrc = 4. ev_message = |REMOTE_JOBLOG: { lv_dest } gave no log line - the job has no log, or reading it failed there|.
    RETURN.
  ENDIF.

  LOOP AT lt_log INTO ls_log WHERE msgid = '00' AND msgno = '550'.
    lv_user = ls_log-msgv4.
    CONDENSE lv_user.
    APPEND lv_user TO lt_user.
  ENDLOOP.
  DELETE lt_user WHERE table_line IS INITIAL.
  SORT lt_user.
  DELETE ADJACENT DUPLICATES FROM lt_user.

  lv_cut = 'false'.
  IF lv_total > lv_max.
    lv_cut = 'true'.
    lv_total = lv_max.
  ENDIF.
  LOOP AT lt_log INTO ls_log FROM 1 TO lv_total.
    lv_text = ls_log-text.
    LOOP AT lt_user INTO lv_user.
      IF lv_user CO 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_'.
        " whole word only: a user ID can be part of a program or table name
        CONCATENATE `\<` lv_user `\>` INTO lv_regex.
        REPLACE ALL OCCURRENCES OF REGEX lv_regex IN lv_text WITH `***` IGNORING CASE.
      ELSE.
        REPLACE ALL OCCURRENCES OF lv_user IN lv_text WITH `***` IGNORING CASE.
      ENDIF.
    ENDLOOP.
    PERFORM remote_read_escape CHANGING lv_text.
    lv_line = ls_log-msgid.
    PERFORM remote_read_escape CHANGING lv_line.
    CONCATENATE lv_sep '{"date":"' ls_log-enterdate '","time":"' ls_log-entertime '","msgtype":"' ls_log-msgtype
                '","msgid":"' lv_line '","msgno":"' ls_log-msgno '","text":"' lv_text '"}' INTO lv_line.
    APPEND lv_line TO lt_json.
    lv_sep = ','.
  ENDLOOP.
  CONCATENATE LINES OF lt_json INTO lv_line.

  lv_num = lv_total.
  CONDENSE lv_num.
  lv_text = lv_jobname.
  PERFORM remote_read_escape CHANGING lv_text.
  lv_quoted = lv_jobcount.
  PERFORM remote_read_escape CHANGING lv_quoted.
  CONCATENATE '{"destination":"' lv_dest '","jobname":"' lv_text '","jobcount":"' lv_quoted '","count":' lv_num
              ',"truncated":' lv_cut ',"lines":[' lv_line ']}' INTO ev_result.
  ev_subrc = 0.
  ev_message = 'OK'.
ENDFORM.

*&---------------------------------------------------------------------*
*& Form JOBLOG_PROGRAM_HR - may the log of a job with this program be read
*&---------------------------------------------------------------------*
* HR data stays closed, in a job log too, unless the caller sends
* allow_hr = 'X' (MCP_HR_DATA=allow). Judged by the program as this
* system knows it: a logical database of HR, a package of the HR components
* (PA, PD, PE, PT, PY), or - customer programs - an infotype, payroll or
* time table it uses. cv_why is filled on refusal; an unknown program is
* refused as well.
FORM joblog_program_hr USING iv_prog TYPE trdir-name
                       CHANGING cv_why TYPE string.
  DATA: lv_ldb   TYPE trdir-ldbname,
        lv_obj   TYPE tadir-obj_name,
        lv_pack  TYPE tadir-devclass,
        lv_comp  TYPE tdevc-component,
        lv_posid TYPE df14l-ps_posid,
        lv_top   TYPE c LENGTH 2,
        lv_tab   TYPE tabname,
        lt_tab   TYPE STANDARD TABLE OF tabname.

  CLEAR cv_why.
  SELECT SINGLE ldbname FROM trdir INTO lv_ldb WHERE name = iv_prog.
  IF sy-subrc <> 0.
    cv_why = 'is unknown on the connected system, so it cannot be checked for HR data'.
    RETURN.
  ENDIF.
  IF lv_ldb CP 'PNP*' OR lv_ldb = 'PCH' OR lv_ldb = 'PAP'.
    cv_why = 'is an HR program (personal data)'.
    RETURN.
  ENDIF.

  lv_obj = iv_prog.
  SELECT SINGLE devclass FROM tadir INTO lv_pack
    WHERE pgmid = 'R3TR' AND object = 'PROG' AND obj_name = lv_obj.
  IF sy-subrc = 0.
    SELECT SINGLE component FROM tdevc INTO lv_comp WHERE devclass = lv_pack.
    IF sy-subrc = 0 AND lv_comp IS NOT INITIAL.
      SELECT SINGLE ps_posid FROM df14l INTO lv_posid WHERE fctr_id = lv_comp AND as4local = 'A'.
      IF sy-subrc = 0.
        lv_top = lv_posid.
        IF ( lv_posid+2(1) = '-' OR lv_posid+2(1) = space )
           AND ( lv_top = 'PA' OR lv_top = 'PD' OR lv_top = 'PE' OR lv_top = 'PT' OR lv_top = 'PY' ).
          cv_why = 'is an HR program (personal data)'.
          RETURN.
        ENDIF.
      ENDIF.
    ENDIF.
  ENDIF.

  IF iv_prog NP 'Z*' AND iv_prog NP 'Y*' AND iv_prog NP '/*'.
    RETURN.
  ENDIF.
  SELECT tabname FROM d010tab INTO TABLE lt_tab
    WHERE master = iv_prog
      AND ( tabname LIKE 'PA%' OR tabname LIKE 'PB%' OR tabname LIKE 'HRP%' OR tabname LIKE 'PCL%'
         OR tabname LIKE 'CATS%' OR tabname LIKE 'PTEX%' OR tabname LIKE 'PTREQ%' OR tabname = 'TEVEN'
         OR tabname LIKE 'P____' OR tabname LIKE 'PS____' OR tabname = 'PERNR' ).
  LOOP AT lt_tab INTO lv_tab.
    " PARTNER, PAYR, PLAFS, ... are not infotypes: PA0002, PB0002, PS0002 and P0002 are
    IF lv_tab(1) = 'P' AND lv_tab NP 'PCL*' AND lv_tab NP 'PTEX*' AND lv_tab NP 'PTREQ*' AND lv_tab <> 'PERNR'
       AND NOT ( lv_tab+1(4) CO '0123456789' AND lv_tab+5(25) = space )
       AND NOT ( lv_tab+1(1) CO 'ABS' AND lv_tab+2(4) CO '0123456789' AND lv_tab+6(24) = space ).
      CONTINUE.
    ENDIF.
    cv_why = |uses the HR table { lv_tab } (personal data)|.
    RETURN.
  ENDLOOP.
ENDFORM.

*&---------------------------------------------------------------------*
*& HR data (personal data) stays closed on every read path
*&---------------------------------------------------------------------*
* TABLE_READ, REMOTE_READ, REMOTE_COUNT and REMOTE_JOBLOG refuse HR data
* unless the caller sends allow_hr = 'X' - the MCP server does so only when
* the user set MCP_HR_DATA=allow in the connection profile. Without the flag
* the answer is always the closed one. The caller's SAP authority applies in
* both cases.
* TABLE_READ_HR: SAP's own HR tables, by name, by an employee number in the
* key, or by the application component of the package (PA, PD, PE, PT, PY).
FORM table_read_hr USING iv_tab TYPE tabname
                   CHANGING cv_why TYPE string.
  DATA: lv_hr    TYPE abap_bool,
        lv_fld   TYPE dd03l-fieldname,
        lv_class TYPE dd02l-contflag,
        lv_obj   TYPE tadir-obj_name,
        lv_pack  TYPE tadir-devclass,
        lv_comp  TYPE tdevc-component,
        lv_posid TYPE df14l-ps_posid,
        lv_top   TYPE c LENGTH 2.

  CLEAR cv_why.
  IF iv_tab CP 'Z*' OR iv_tab CP 'Y*' OR iv_tab CP '/*'.
    RETURN.
  ENDIF.
  IF ( ( iv_tab(2) = 'PA' OR iv_tab(2) = 'PB' ) AND iv_tab+2(4) CO '0123456789' AND iv_tab+6(24) = space )
     OR iv_tab CP 'HRP*' OR iv_tab CP 'HRT*' OR iv_tab CP 'PCL*' OR iv_tab CP 'CATS*'
     OR iv_tab = 'TEVEN' OR iv_tab CP 'PTEX*' OR iv_tab CP 'PTREQ*'.
    lv_hr = abap_true.
  ENDIF.
  IF lv_hr = abap_false.
    SELECT SINGLE fieldname FROM dd03l INTO lv_fld
      WHERE tabname = iv_tab AND as4local = 'A' AND as4vers = '0000' AND keyflag = 'X'
        AND ( fieldname = 'PERNR' OR rollname = 'PERNR_D' OR rollname = 'P_PERNR' OR rollname = 'PERSNO' ).
    IF sy-subrc = 0.
      lv_hr = abap_true.
    ENDIF.
  ENDIF.
  IF lv_hr = abap_false.
    SELECT SINGLE contflag FROM dd02l INTO lv_class
      WHERE tabname = iv_tab AND as4local = 'A' AND as4vers = '0000'.
    IF sy-subrc = 0 AND ( lv_class = 'A' OR lv_class = 'L' ).
      lv_obj = iv_tab.
      SELECT SINGLE devclass FROM tadir INTO lv_pack
        WHERE pgmid = 'R3TR' AND object = 'TABL' AND obj_name = lv_obj.
      IF sy-subrc = 0.
        SELECT SINGLE component FROM tdevc INTO lv_comp WHERE devclass = lv_pack.
        IF sy-subrc = 0 AND lv_comp IS NOT INITIAL.
          SELECT SINGLE ps_posid FROM df14l INTO lv_posid WHERE fctr_id = lv_comp AND as4local = 'A'.
          IF sy-subrc = 0.
            lv_top = lv_posid.
            IF ( lv_posid+2(1) = '-' OR lv_posid+2(1) = space )
               AND ( lv_top = 'PA' OR lv_top = 'PD' OR lv_top = 'PE' OR lv_top = 'PT' OR lv_top = 'PY' ).
              lv_hr = abap_true.
            ENDIF.
          ENDIF.
        ENDIF.
      ENDIF.
    ENDIF.
  ENDIF.
  IF lv_hr = abap_true.
    cv_why = 'holds HR data (personal data)'.
  ENDIF.
ENDFORM.

* TABLE_READ_PERSONAL: SAP's HR tables and the customer tables with HR data.
FORM table_read_personal USING iv_tab TYPE tabname
                         CHANGING cv_why TYPE string.
  DATA lv_cust TYPE c LENGTH 1.

  PERFORM table_read_hr USING iv_tab CHANGING cv_why.
  IF cv_why IS INITIAL.
    PERFORM table_read_customer USING iv_tab CHANGING lv_cust cv_why.
  ENDIF.
ENDFORM.

* REMOTE_TABLE_CHECK: a table of another system, judged by the dictionary of
* this one. A view is judged by its base tables; a name unknown here cannot
* be checked and is refused. Credential tables stay closed with iv_hr too.
FORM remote_table_check USING iv_tab TYPE tabname
                              iv_hr  TYPE string
                        CHANGING cv_why TYPE string.
  DATA: lt_names TYPE STANDARD TABLE OF tabname,
        lt_base  TYPE STANDARD TABLE OF tabname,
        lv_name  TYPE tabname,
        lv_base  TYPE tabname,
        lv_view  TYPE dd25l-viewname,
        lv_found TYPE dd02l-tabname,
        lv_why   TYPE string,
        lv_next  TYPE i.

  CLEAR cv_why.
  APPEND iv_tab TO lt_names.
  lv_next = 1.
  WHILE lv_next <= lines( lt_names ).
    READ TABLE lt_names INTO lv_name INDEX lv_next.
    lv_next = lv_next + 1.
    CLEAR lv_why.
    IF lv_name CP 'RFCDES*' OR lv_name = 'RSECTAB' OR lv_name = 'RSECACTB'
       OR lv_name CP 'USR*' OR lv_name CP 'UST*' OR lv_name CP 'USH*' OR lv_name CP 'AGR_*'
       OR lv_name CP 'SSF_PSE*' OR lv_name CP 'STRUST*' OR lv_name CP 'SNC*'
       OR lv_name CP 'TRUSTED*' OR lv_name CP 'RSAU*'.
      lv_why = 'holds credentials or user data'.
    ELSE.
      SELECT SINGLE viewname FROM dd25l INTO lv_view
        WHERE viewname = lv_name AND as4local = 'A'.
      IF sy-subrc = 0.
        CLEAR lt_base.
        SELECT tabname FROM dd26s INTO TABLE lt_base
          WHERE viewname = lv_name AND as4local = 'A'.
        IF lt_base IS INITIAL.
          lv_why = 'is a view without known base tables'.
        ENDIF.
        LOOP AT lt_base INTO lv_base.
          READ TABLE lt_names TRANSPORTING NO FIELDS WITH KEY table_line = lv_base.
          IF sy-subrc <> 0.
            APPEND lv_base TO lt_names.
          ENDIF.
        ENDLOOP.
      ELSE.
        SELECT SINGLE tabname FROM dd02l INTO lv_found
          WHERE tabname = lv_name AND as4local = 'A'.
        IF sy-subrc <> 0.
          lv_why = 'is unknown in the dictionary here, so it cannot be checked'.
        ELSEIF iv_hr <> 'X'.
          PERFORM table_read_personal USING lv_name CHANGING lv_why.
        ENDIF.
      ENDIF.
    ENDIF.
    IF lv_why IS NOT INITIAL.
      IF lv_name = iv_tab.
        cv_why = lv_why.
      ELSE.
        cv_why = |reads table { lv_name }, which { lv_why },|.
      ENDIF.
      RETURN.
    ENDIF.
  ENDWHILE.
ENDFORM.

* TABLE_READ_CUSTOMER: is it a customer table, and does it hold HR data.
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
*& Form VARIANT_CREATE - save a selection screen variant of a report
*&---------------------------------------------------------------------*
* Saves a variant of a customer report (Z*, Y*, own namespace) in the logon
* client with RS_CREATE_VARIANT, so that a test can be started with values
* filled in. The report itself is never run.
* Refused: SAP reports, a production client, names of SAP / system variants,
* an unknown selection screen field, and a variant that exists already -
* overwrite = 'X' replaces only one the same user made.
* The field names are checked on the selection screen (dynamic selections are
* not supported); whether an obligatory field is filled is not checked.
* Values are in internal format (date YYYYMMDD, leading zeros). Fields that
* are not sent are saved as RS_REFRESH_FROM_SELECTOPTIONS gives them: the
* defaults a report sets while it starts are not in there.
* params: program, variant, description, overwrite,
*         values = [{"name","sign","option","low","high"}]
* result: {"program","variant","client","created","read_back","unsent":[..],
*         "values":[..]}
*         created false = an own variant was replaced; values = read back;
*         unsent = fields nobody sent that were saved with a value
FORM variant_create USING iv_params TYPE string CHANGING ev_subrc TYPE i ev_message TYPE string ev_result TYPE string.
  TYPES: BEGIN OF ty_val,
           name   TYPE string,
           sign   TYPE string,
           option TYPE string,
           low    TYPE string,
           high   TYPE string,
         END OF ty_val.
  TYPES ty_vals TYPE STANDARD TABLE OF ty_val WITH DEFAULT KEY.
  DATA: BEGIN OF ls_input,
          program     TYPE string,
          variant     TYPE string,
          description TYPE string,
          overwrite   TYPE string,
          values      TYPE ty_vals,
        END OF ls_input.
  DATA: lt_val   TYPE ty_vals,
        lv_descr TYPE string,
        lv_over  TYPE string.
  DATA: ls_val    TYPE ty_val,
        lv_sprog  TYPE string,
        lv_svari  TYPE string,
        lv_prog   TYPE varid-report,
        lv_vari   TYPE varid-variant,
        lv_cat    TYPE t000-cccategory,
        lv_subc   TYPE trdir-subc,
        lv_secu   TYPE trdir-secu,
        lv_ename  TYPE varid-ename,
        lv_aename TYPE varid-aename,
        lv_own    TYPE c LENGTH 1,
        lv_ns     TYPE string,
        lv_space  TYPE trnspace-namespace,
        lv_role   TYPE trnspace-role,
        lv_sapns  TYPE trnspace-sapflag,
        lv_unsent TYPE string,
        lv_usep   TYPE string,
        lv_exists TYPE c LENGTH 1,
        ls_desc   TYPE varid,
        ls_text   TYPE varit,
        lt_text   TYPE STANDARD TABLE OF varit,
        lt_screen TYPE STANDARD TABLE OF rsparams,
        lt_par    TYPE STANDARD TABLE OF rsparams,
        lt_rest   TYPE STANDARD TABLE OF rsparams,
        lt_read   TYPE STANDARD TABLE OF rsparams,
        ls_scr    TYPE rsparams,
        ls_par    TYPE rsparams,
        lv_bad    TYPE string,
        lv_known  TYPE string,
        lv_rc     TYPE i,
        lv_back   TYPE string,
        lv_made   TYPE string,
        lv_low    TYPE string,
        lv_high   TYPE string,
        lv_line   TYPE string,
        lv_sep    TYPE string,
        lt_json   TYPE STANDARD TABLE OF string.

  ev_result = '{}'.
  ev_subrc  = 4.
  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_input ).
  lv_sprog = to_upper( condense( ls_input-program ) ).
  lv_svari = to_upper( condense( ls_input-variant ) ).
  lv_descr = ls_input-description.
  lv_over  = ls_input-overwrite.
  lt_val   = ls_input-values.

  IF lv_sprog IS INITIAL OR strlen( lv_sprog ) > 40.
    ev_message = 'VARIANT_CREATE: program is missing or too long'.
    RETURN.
  ENDIF.
  IF lv_sprog CP 'Z*' OR lv_sprog CP 'Y*'.
    lv_own = 'X'.
  ELSEIF lv_sprog CP '/*'.
    FIND REGEX '^(/[^/]+/)' IN lv_sprog SUBMATCHES lv_ns.
    IF sy-subrc = 0.
      lv_space = lv_ns.
      SELECT SINGLE role sapflag FROM trnspace INTO (lv_role, lv_sapns) WHERE namespace = lv_space.
      IF sy-subrc = 0 AND lv_role = 'P' AND lv_sapns IS INITIAL.
        lv_own = 'X'.
      ENDIF.
    ENDIF.
  ENDIF.
  IF lv_own <> 'X'.
    ev_message = |VARIANT_CREATE: { lv_sprog } is not a customer program (Z*, Y*, own namespace)|.
    RETURN.
  ENDIF.
  IF lv_svari IS INITIAL OR strlen( lv_svari ) > 14 OR lv_svari CN 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'.
    ev_message = 'VARIANT_CREATE: the variant name has 1 to 14 characters: A-Z, 0-9, _ and -'.
    RETURN.
  ENDIF.
  IF lt_val IS INITIAL.
    ev_message = 'VARIANT_CREATE: no values were sent'.
    RETURN.
  ENDIF.
  lv_prog = lv_sprog.
  lv_vari = lv_svari.

  SELECT SINGLE cccategory FROM t000 INTO lv_cat WHERE mandt = sy-mandt.
  IF sy-subrc <> 0 OR lv_cat = 'P'.
    ev_subrc = 8.
    ev_message = |VARIANT_CREATE: variants are not written in the production client { sy-mandt }|.
    RETURN.
  ENDIF.

  SELECT SINGLE subc secu FROM trdir INTO (lv_subc, lv_secu) WHERE name = lv_prog.
  IF sy-subrc <> 0.
    ev_message = |VARIANT_CREATE: program { lv_prog } does not exist|.
    RETURN.
  ENDIF.
  IF lv_subc <> '1'.
    ev_message = |VARIANT_CREATE: { lv_prog } is not an executable program, so it has no variants|.
    RETURN.
  ENDIF.
  IF lv_secu IS NOT INITIAL.
    AUTHORITY-CHECK OBJECT 'S_PROGRAM'
      ID 'P_GROUP'  FIELD lv_secu
      ID 'P_ACTION' FIELD 'VARIANT'.
    IF sy-subrc <> 0.
      ev_subrc = 8.
      ev_message = |VARIANT_CREATE: no authority for variants of { lv_prog } (S_PROGRAM, VARIANT)|.
      RETURN.
    ENDIF.
  ENDIF.

  SELECT SINGLE ename aename FROM varid INTO (lv_ename, lv_aename)
    WHERE report = lv_prog AND variant = lv_vari.
  IF sy-subrc = 0.
    lv_exists = 'X'.
    IF lv_over <> 'X'.
      ev_message = |VARIANT_CREATE: variant { lv_vari } of { lv_prog } exists already in client { sy-mandt } - nothing was changed|.
      RETURN.
    ENDIF.
    IF lv_ename <> sy-uname OR ( lv_aename IS NOT INITIAL AND lv_aename <> sy-uname ).
      ev_subrc = 8.
      ev_message = |VARIANT_CREATE: variant { lv_vari } of { lv_prog } was made or changed by another user and is not overwritten|.
      RETURN.
    ENDIF.
  ENDIF.

  " The fields of the selection screen: names, kind (P / S) and first values.
  CALL FUNCTION 'RS_REFRESH_FROM_SELECTOPTIONS'
    EXPORTING
      curr_report     = lv_prog
    TABLES
      selection_table = lt_screen
    EXCEPTIONS
      not_found       = 1
      no_report       = 2
      error_message   = 10
      OTHERS          = 3.
  IF sy-subrc <> 0 OR lt_screen IS INITIAL.
    ev_message = |VARIANT_CREATE: the selection screen fields of { lv_prog } could not be read, or it has none - nothing was saved|.
    RETURN.
  ENDIF.

  LOOP AT lt_val INTO ls_val.
    CLEAR ls_par.
    ls_val-name   = to_upper( condense( ls_val-name ) ).
    ls_val-sign   = to_upper( condense( ls_val-sign ) ).
    ls_val-option = to_upper( condense( ls_val-option ) ).
    IF ls_val-name IS INITIAL OR strlen( ls_val-name ) > 8.
      ev_message = |VARIANT_CREATE: "{ ls_val-name }" is not a selection screen field name|.
      RETURN.
    ENDIF.
    IF strlen( ls_val-low ) > 45 OR strlen( ls_val-high ) > 45.
      ev_message = |VARIANT_CREATE: a value of { ls_val-name } is longer than 45 characters|.
      RETURN.
    ENDIF.
    ls_par-selname = ls_val-name.
    READ TABLE lt_screen INTO ls_scr WITH KEY selname = ls_par-selname.
    IF sy-subrc <> 0.
      lv_bad = |{ lv_bad } { ls_val-name }|.
      CONTINUE.
    ENDIF.
    ls_par-kind = ls_scr-kind.
    ls_par-low = ls_val-low.
    IF ls_par-kind = 'S'.
      IF ls_val-sign IS INITIAL.
        ls_val-sign = 'I'.
      ENDIF.
      IF ls_val-option IS INITIAL.
        IF ls_val-high IS NOT INITIAL.
          ls_val-option = 'BT'.
        ELSEIF ls_val-low CS '*'.
          ls_val-option = 'CP'.
        ELSE.
          ls_val-option = 'EQ'.
        ENDIF.
      ENDIF.
      IF ( ls_val-sign <> 'I' AND ls_val-sign <> 'E' )
         OR ( ls_val-option <> 'EQ' AND ls_val-option <> 'NE' AND ls_val-option <> 'GT' AND ls_val-option <> 'GE'
          AND ls_val-option <> 'LT' AND ls_val-option <> 'LE' AND ls_val-option <> 'BT' AND ls_val-option <> 'NB'
          AND ls_val-option <> 'CP' AND ls_val-option <> 'NP' ).
        ev_message = |VARIANT_CREATE: { ls_val-name } has an unknown sign or option|.
        RETURN.
      ENDIF.
      ls_par-sign   = ls_val-sign.
      ls_par-option = ls_val-option.
      ls_par-high   = ls_val-high.
    ELSE.
      READ TABLE lt_par TRANSPORTING NO FIELDS WITH KEY selname = ls_par-selname.
      IF sy-subrc = 0 OR ls_val-high IS NOT INITIAL.
        ev_message = |VARIANT_CREATE: { ls_val-name } is a parameter and takes one value|.
        RETURN.
      ENDIF.
    ENDIF.
    APPEND ls_par TO lt_par.
  ENDLOOP.
  IF lv_bad IS NOT INITIAL.
    LOOP AT lt_screen INTO ls_scr.
      IF ls_scr-selname <> ls_par-selname OR lv_known IS INITIAL.
        lv_known = |{ lv_known } { ls_scr-selname }|.
      ENDIF.
      ls_par-selname = ls_scr-selname.
    ENDLOOP.
    ev_message = |VARIANT_CREATE: not on the selection screen of { lv_prog }:{ lv_bad } - its fields:{ lv_known }|.
    RETURN.
  ENDIF.
  LOOP AT lt_screen INTO ls_scr.
    READ TABLE lt_par TRANSPORTING NO FIELDS WITH KEY selname = ls_scr-selname.
    IF sy-subrc = 0 OR ( ls_scr-kind = 'S' AND ls_scr-option IS INITIAL ).
      CONTINUE.
    ENDIF.
    APPEND ls_scr TO lt_rest.
    " saved with a value nobody asked for: a radio button of the same group as
    " one that was sent would leave two of them set
    IF ls_scr-low IS NOT INITIAL OR ls_scr-high IS NOT INITIAL.
      CONCATENATE lv_unsent lv_usep '"' ls_scr-selname '"' INTO lv_unsent.
      lv_usep = ','.
    ENDIF.
  ENDLOOP.
  APPEND LINES OF lt_rest TO lt_par.

  ls_desc-mandt      = sy-mandt.
  ls_desc-report     = lv_prog.
  ls_desc-variant    = lv_vari.
  ls_desc-environmnt = 'A'. " dialog and background
  ls_desc-version    = '1'.
  ls_desc-mlangu     = sy-langu.
  ls_desc-ename      = sy-uname.
  ls_desc-edat       = sy-datum.
  ls_desc-etime      = sy-uzeit.
  ls_text-mandt      = sy-mandt.
  ls_text-langu      = sy-langu.
  ls_text-report     = lv_prog.
  ls_text-variant    = lv_vari.
  ls_text-vtext      = lv_descr.
  IF ls_text-vtext IS INITIAL.
    ls_text-vtext    = lv_vari.
  ENDIF.
  APPEND ls_text TO lt_text.

  IF lv_exists = 'X'.
    CALL FUNCTION 'RS_CHANGE_CREATED_VARIANT'
      EXPORTING
        curr_report               = lv_prog
        curr_variant              = lv_vari
        vari_desc                 = ls_desc
      TABLES
        vari_contents             = lt_par
        vari_text                 = lt_text
      EXCEPTIONS
        illegal_report_or_variant = 1
        illegal_variantname       = 2
        not_authorized            = 3
        not_executed              = 4
        report_not_existent       = 5
        report_not_supplied       = 6
        variant_locked            = 8
        error_message             = 10
        OTHERS                    = 9.
    lv_rc = sy-subrc.
    lv_made = 'false'.
  ELSE.
    CALL FUNCTION 'RS_CREATE_VARIANT'
      EXPORTING
        curr_report               = lv_prog
        curr_variant              = lv_vari
        vari_desc                 = ls_desc
      TABLES
        vari_contents             = lt_par
        vari_text                 = lt_text
      EXCEPTIONS
        illegal_report_or_variant = 1
        illegal_variantname       = 2
        not_authorized            = 3
        not_executed              = 4
        report_not_existent       = 5
        report_not_supplied       = 6
        variant_exists            = 7
        variant_locked            = 8
        error_message             = 10
        OTHERS                    = 9.
    lv_rc = sy-subrc.
    lv_made = 'true'.
  ENDIF.
  IF lv_rc <> 0.
    IF lv_rc = 10.
      MESSAGE ID sy-msgid TYPE 'E' NUMBER sy-msgno WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO ev_message.
    ENDIF.
    ROLLBACK WORK.
    ev_subrc = 8.
    CASE lv_rc.
      WHEN 10. " the message itself
      WHEN 1 OR 2. ev_message = 'the report or the variant name is not accepted'.
      WHEN 3. ev_message = 'no authority'.
      WHEN 7. ev_message = 'the variant exists already'.
      WHEN 8. ev_message = 'the variant is locked by another user'.
      WHEN OTHERS. ev_message = |SAP did not save it (reason { lv_rc })|.
    ENDCASE.
    ev_message = |VARIANT_CREATE: { lv_vari } of { lv_prog }: { ev_message }|.
    RETURN.
  ENDIF.
  COMMIT WORK.
  SELECT SINGLE ename FROM varid INTO lv_ename
    WHERE report = lv_prog AND variant = lv_vari.
  IF sy-subrc <> 0.
    ev_subrc = 8.
    ev_message = |VARIANT_CREATE: SAP reported no error, but variant { lv_vari } of { lv_prog } does not exist|.
    RETURN.
  ENDIF.

  " Saved. What SAP holds now is read back; a failure here must not look like
  " a variant that was not saved.
  lv_back = 'false'.
  TRY.
      CALL FUNCTION 'RS_VARIANT_CONTENTS'
        EXPORTING
          report               = lv_prog
          variant              = lv_vari
          move_or_write        = 'M'
        TABLES
          valutab              = lt_read
        EXCEPTIONS
          variant_non_existent = 1
          variant_obsolete     = 2
          error_message        = 10
          OTHERS               = 3.
      IF sy-subrc = 0.
        lv_back = 'true'.
      ENDIF.
    CATCH cx_root.
      CLEAR lt_read.
  ENDTRY.
  LOOP AT lt_read INTO ls_par.
    lv_low  = ls_par-low.
    lv_high = ls_par-high.
    PERFORM remote_read_escape CHANGING lv_low.
    PERFORM remote_read_escape CHANGING lv_high.
    CONCATENATE lv_sep '{"name":"' ls_par-selname '","kind":"' ls_par-kind '","sign":"' ls_par-sign
                '","option":"' ls_par-option '","low":"' lv_low '","high":"' lv_high '"}' INTO lv_line.
    APPEND lv_line TO lt_json.
    lv_sep = ','.
  ENDLOOP.
  CONCATENATE LINES OF lt_json INTO lv_line.
  CONCATENATE '{"program":"' lv_prog '","variant":"' lv_vari '","client":"' sy-mandt '","created":' lv_made
              ',"read_back":' lv_back ',"unsent":[' lv_unsent '],"values":[' lv_line ']}' INTO ev_result.
  ev_subrc = 0.
  ev_message = 'OK'.
ENDFORM.
