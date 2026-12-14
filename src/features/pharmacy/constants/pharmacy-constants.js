export const PAGE_SIZE = 25;

// The Pharmacy module's own routes (moved from /clinic/pharmacy in Slice 4). A sale return is posted once and never edited: no edit route.
export const paths = {
  sales: "/pharmacy/sales",
  saleView: (id) => `/pharmacy/sales/${id}`,
  collections: "/pharmacy/collections",
  returns: "/pharmacy/returns",
  newReturn: "/pharmacy/returns/new",
  returnView: (id) => `/pharmacy/returns/${id}`,
  returnPrint: (id) => `/pharmacy/returns/${id}/print`,
};

// Rights of the sale-return screens (migration 0152). Making a refund at the same time also needs PHARM.REFUND.ADD.
export const RETURN_RIGHTS = {
  ACCESS: "PHARM.RETURN.ACCESS",
  VIEW: "PHARM.RETURN.VIEW",
  ADD: "PHARM.RETURN.ADD",
  PRINT: "PHARM.RETURN.PRINT",
};
export const REFUND_ADD_RIGHT = "PHARM.REFUND.ADD";
