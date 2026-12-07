# Ariba - SAP Ariba Integration SPRO Configuration
# Ariba - SAP Ariba 통합 SPRO 설정

## Enterprise Structure / Integration Setup
| Config Name | Table/View | Description |
|------------|-----------|-------------|
| Define Integration Scenarios for Ariba | - | Ariba Integration Scenario definition / Ariba 통합 시나리오 정의 |
| Configure Ariba Network Connection | ARBFND_C_ENDPNT | Ariba Network Connection configuration / Ariba 네트워크 연결 설정 |
| Define Ariba System ID | ARBFND_C_DCXML_S | Ariba System ID definition / Ariba 시스템 ID 정의 |
| Configure RFC Destinations for Ariba | - | RFC Destination configuration for Ariba / Ariba용 RFC 대상 설정 |
| Define Logical Ports for Ariba Web Services | - | Logical Port definition for Ariba Web Services / Ariba 웹 서비스 논리적 포트 정의 |
| Map SAP Company Code to Ariba Realm | ARBERP_C_CCANID | Map SAP Company Code to Ariba Realm / SAP 회사코드를 Ariba 영역에 매핑 |

## Procurement Integration (Ariba Buying)
| Config Name | Table/View | Description |
|------------|-----------|-------------|
| Configure Punch-Out Catalog Integration | - | Punch-Out Catalog Integration configuration / Punch-Out 카탈로그 통합 설정 |
| Define Requisition Transfer to Ariba | - | Requisition Transfer to Ariba definition / Ariba로의 구매 요청 전송 정의 |
| Configure PO Transfer from SAP to Ariba | ARBERP_C_POCUST | PO Transfer configuration from SAP to Ariba / SAP에서 Ariba로의 PO 전송 설정 |
| Define Confirmation/Invoice Transfer | ARBERP_C_MSGCUST | Confirmation/Invoice Transfer definition / 확인/송장 전송 정의 |
| Configure Goods Receipt Transfer | - | Goods Receipt Transfer configuration / 입고 전송 설정 |
| Define Approval Workflow Integration | - | Approval Workflow Integration definition / 승인 워크플로우 통합 정의 |

## Sourcing Integration (Ariba Sourcing)
| Config Name | Table/View | Description |
|------------|-----------|-------------|
| Configure RFx Transfer to Ariba | - | RFx Transfer to Ariba configuration / Ariba로의 RFx 전송 설정 |
| Define Contract Transfer (Ariba→SAP) | - | Contract Transfer definition (Ariba→SAP) / 계약 전송 정의 (Ariba→SAP) |
| Configure Supplier Qualification Data | - | Supplier Qualification Data configuration / 공급업체 자격 데이터 설정 |
| Define Commodity Code Mapping | - | Commodity Code Mapping definition / 상품 코드 매핑 정의 |

## Supplier Management (Ariba SLP)
| Config Name | Table/View | Description |
|------------|-----------|-------------|
| Configure Supplier Master Data Sync | - | Supplier Master Data Sync configuration / 공급업체 마스터 데이터 동기화 설정 |
| Define Vendor Account Group for Ariba Suppliers | - | Vendor Account Group definition for Ariba Suppliers / Ariba 공급업체용 계정 그룹 정의 |
| Configure Ariba Network Vendor ID Mapping | ARBERP_C_VENANID | Ariba Network Vendor ID Mapping configuration / Ariba Network ID 매핑 설정 |
| Define Supplier Evaluation Transfer | - | Supplier Evaluation Transfer definition / 공급업체 평가 전송 정의 |

## Invoice Management (Ariba Invoice)
| Config Name | Table/View | Description |
|------------|-----------|-------------|
| Configure Invoice Transfer from Ariba | ARBERP_C_LIVCUST | Electronic Invoice Transfer configuration from Ariba / Ariba에서의 전자 송장 전송 설정 |
| Define Three-Way Match Settings | - | Three-Way Match Settings definition / 3방향 매칭 설정 정의 |
| Configure Invoice Approval Routing | - | Invoice Approval Routing configuration / 송장 승인 라우팅 설정 |
| Define Tolerance Settings for e-Invoicing | - | Tolerance Settings definition for e-Invoicing / 전자 송장 허용 오차 설정 정의 |
| Configure Payment Terms Mapping | - | Payment Terms Mapping configuration / 지급 조건 매핑 설정 |

## IDoc / Middleware Configuration
| Config Name | Table/View | Description |
|------------|-----------|-------------|
| Define IDoc Message Types for Ariba | - | IDoc Message Type definition for Ariba / Ariba용 IDoc 메시지 유형 정의 |
| Configure Partner Profiles for Ariba | EDPP1 | Partner Profile configuration for Ariba / Ariba용 파트너 프로파일 설정 |
| Define Port for Ariba IDoc Exchange | EDIPORT | Port definition for Ariba IDoc Exchange / Ariba IDoc 교환 포트 정의 |
| Configure cXML Mapping Rules | ARBFND_C_MSGCUST | cXML Mapping Rule configuration / cXML 매핑 규칙 설정 |
