* ZMCP_ADT_DISPATCH - action MSAG_UPDATE (MCP tool UpdateMessageClass:
* deletes, and adds / changes where the ADT message class API fails).
*
* NOT a standalone object. A snippet to paste into the LIVE dispatcher of
* the target system - read and back up the live source first.
*
* Prerequisite: FM ZMCP_MSAG_UPDATE (abap/zmcp_msag_update.abap) active in
* function group ZMCP_ADT_UTILS. ECC / BASIS 7.40+ only (/UI2/CL_JSON).
* WRITES: DEV systems only; Z / Y message classes only.
*
* params: message_class, transport, upserts [{number,text,self_explanatory}],
*         deletes ["nnn"] - the whole params JSON goes to ZMCP_MSAG_UPDATE
*         as IV_CHANGES (it reads upserts / deletes from it).
* result: EV_RESULT of ZMCP_MSAG_UPDATE
*         {"message_class","package","master_language","korrnum","local",
*          "added","changed","deleted"}

*======================================================================*
* 1. In the CASE iv_action of FUNCTION zmcp_adt_dispatch, insert before
*    WHEN OTHERS:
*
*        WHEN 'MSAG_UPDATE'. PERFORM msag_update USING iv_params CHANGING ev_subrc ev_message ev_result.
*
* 2. Append at the end of the function group include:
*======================================================================*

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
