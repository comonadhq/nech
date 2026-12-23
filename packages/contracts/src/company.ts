import {
  NECH_COMPANY_NUMBER,
  NECH_OPERATOR_COUNTRY,
  NECH_OPERATOR_NAME,
} from "./mcp-identity";

export const NECH_COMPANY = {
  legalName: NECH_OPERATOR_NAME,
  registeredIn: NECH_OPERATOR_COUNTRY,
  companyNumber: NECH_COMPANY_NUMBER,
  vatNumber: "GB 519 2326 95",
  dataProtectionNumber: "ZB690438",
  registeredOffice: "71-75 Shelton Street, Covent Garden, London WC2H\u00a09JQ",
  contactEmail: "alex@comonad.co.uk",
} as const;
