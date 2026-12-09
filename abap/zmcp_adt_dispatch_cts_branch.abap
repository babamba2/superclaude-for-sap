* ZMCP_ADT_DISPATCH - action CTS_MANAGE (MCP tools CreateTransport fallback
* and UpdateTransport: create / change a transport request on systems whose
* ADT cannot, BASIS < 7.50).
*
* NOT a standalone object. A snippet to paste into the LIVE dispatcher of
* the target system - read and back up the live source first.
*
* Prerequisite: FM ZMCP_CTS_MANAGE (abap/zmcp_cts_manage.abap) active in
* function group ZMCP_ADT_UTILS, not remote-enabled (no FORM, one self-contained
* source). ECC / BASIS 7.40+ (/UI2/CL_JSON).
* WRITES to the transport system: DEV systems only; no release, no delete.
*
* params: action CREATE | ADD_OBJECT | CHANGE plus the fields of that action
*         (see the header of zmcp_cts_manage.abap) - the whole params JSON
*         goes to ZMCP_CTS_MANAGE as IV_PARAMS.
* result: EV_RESULT of ZMCP_CTS_MANAGE
*         {"request","task","type","description","target","owner","client",
*          "status","added":[],"changed":[]}

*======================================================================*
* 1. In the CASE iv_action of FUNCTION zmcp_adt_dispatch, insert before
*    WHEN OTHERS:
*
*        WHEN 'CTS_MANAGE'. PERFORM cts_manage USING iv_params CHANGING ev_subrc ev_message ev_result.
*
* 2. Append at the end of the function group include:
*======================================================================*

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
