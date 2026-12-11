* ZMCP_ADT_DISPATCH - action SOURCE (source access when the
* profile has SAP_SOURCE_BACKEND=odata). Experimental.
*
* NOT a standalone object. A snippet to paste into the LIVE dispatcher of
* the target system - read and back up the live source first.
*
* Prerequisite: FM ZMCP_ADT_SOURCE (abap/zmcp_adt_source_ecc.abap) active in
* function group ZMCP_ADT_SRC. Reads run on ECC 7.40 and S/4HANA.
* Action WRITE is forwarded by ZMCP_ADT_SOURCE to ZMCP_ADT_SOURCE_WRITE
* (saves and activates), WRITE_CDS (S/4HANA) to _WRITE_CDS. DEV only.
*
* params: action READ   - type PROG | INCL | FUNC, name, version A | I
*         action SEARCH - pattern, type '' | PROG | INCL | FUNC | FUGR, max
*         The whole params JSON goes to the FM; with an empty IV_ACTION the
*         FM takes the action from the JSON.
* result: EV_RESULT of ZMCP_ADT_SOURCE; EV_SUBRC 0 ok, 4 not found, 8 error.

*======================================================================*
* 1. In the CASE iv_action of FUNCTION zmcp_adt_dispatch, insert before
*    WHEN OTHERS:
*
*        WHEN 'SOURCE'. PERFORM source_access USING iv_params CHANGING ev_subrc ev_message ev_result.
*
* 2. Append at the end of the function group include:
*======================================================================*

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
