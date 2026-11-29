# Basic Clinic Management System -- Requirements

## 1. Project Overview

A basic Clinic Management System (CMS) to manage patient registration,
repeat visits, doctor consultations, procedure billing, pharmacy
purchases, pharmacy sales, inventory, payments, and operational reports.

The system should support a single clinic initially, with the
flexibility to expand to multiple branches later.

## 2. Main Modules

1.  Patient Management
2.  OP Consultation and Revisit Management
3.  Procedure Management and Billing
4.  Pharmacy Purchase Management
5.  Pharmacy Sales
6.  Inventory Management
7.  Reports and Dashboard
8.  User, Role, and Audit Management

## 3. Functional Requirements

### 3.1 Patient Registration

-   Generate a unique patient number (UHID) automatically.
-   Capture patient name, date of birth, age, gender, mobile number, and
    address.
-   Optionally capture a patient photograph.
-   Capture emergency contact details.
-   Maintain patient category, medical history, and allergy information.
-   Search existing patients by UHID, name, or mobile number.
-   Detect possible duplicate patient registrations.
-   Maintain a single patient record across all visits.

### 3.2 Patient Visit and Revisit Management

Each patient may have multiple visits linked to the same UHID. A revisit
must not create a new patient registration.

  -----------------------------------------------------------------------
  Feature                             Description
  ----------------------------------- -----------------------------------
  New Visit                           Create the patient's first or
                                      subsequent consultation visit

  Revisit                             Retrieve an existing patient and
                                      create a new visit

  Visit Number                        Generate a unique visit number
                                      automatically

  Visit Date                          Record visit date and time

  Doctor                              Assign the consulting doctor

  Department                          Assign the consultation department

  Chief Complaint                     Record the patient's complaints

  Diagnosis                           Record the doctor's diagnosis

  Prescription                        Record prescribed medicines

  Follow-up                           Record the next appointment or
                                      follow-up date
  -----------------------------------------------------------------------

Additional capabilities: - View previous visits and consultation
history. - View previous diagnoses and prescriptions. - Record
consultation notes and follow-up instructions. - Configure consultation
and revisit charges, if applicable.

### 3.3 Procedure Management and Billing

Maintain a procedure/service master with configurable categories and
rates.

Example procedure rates (illustrative only):

  Procedure           Example Rate
  ----------------- --------------
  ECG                         ₹250
  Nebulization                ₹150
  Dressing                    ₹300
  Injection                   ₹100
  IV Infusion                 ₹350
  Minor Procedure           ₹1,000

Required features: - Procedure master and procedure category. -
Configure standard procedure rates. - Support doctor-wise or
department-wise procedure assignment where required. - Add multiple
procedures to one patient bill. - Apply configurable discounts and
applicable taxes. - Support cash, UPI, and card payments. - Support
partial payments and outstanding balances. - Handle bill cancellation,
credit notes, and refunds with authorization. - Print or export patient
receipts. - Maintain a complete billing audit trail.

### 3.4 Pharmacy Purchase Management

#### Purchase workflow

1.  Maintain supplier master.
2.  Enter supplier purchase invoice.
3.  Add medicine items and quantities.
4.  Record batch number and expiry date.
5.  Record purchase rate, MRP, selling rate, discounts, and applicable
    GST.
6.  Post the purchase invoice.
7.  Update batch-wise pharmacy stock.
8.  Record supplier payments and outstanding balances.

Required features: - Supplier master. - Medicine/item master. - Purchase
invoice entry. - Purchase return. - Batch number management. - Expiry
date tracking. - MRP, purchase rate, and selling rate. - GST and
discount configuration. - Stock ledger. - Supplier outstanding
management. - Low-stock and near-expiry alerts.

### 3.5 Pharmacy Sales

Support both patient-linked prescription sales and direct counter sales.

Required features: - Patient-linked pharmacy sales. - Walk-in/customer
counter sales. - Prescription-based medicine sales. - Batch-wise
medicine selection. - Automatic stock deduction. - Prevent sale of
expired or unavailable stock. - GST invoice generation, where
applicable. - Sales returns and refund handling. - Discount
management. - Cash, UPI, and card payment modes. - Daily sales and
collection reports. - Track the user who created, edited, or cancelled a
sale.

### 3.6 Inventory Management

-   Maintain stock by medicine, batch, and expiry date.
-   Record all stock receipts and issues.
-   Maintain a stock ledger for every inventory movement.
-   Support stock adjustments with reason and authorization.
-   Provide low-stock and expiry alerts.
-   Support physical stock verification.
-   Provide current stock and stock valuation reports.
-   Consider FEFO (First Expiry, First Out) when selecting batches for
    dispensing.

**Important design rule:** Do not manage pharmacy inventory only by
updating a medicine-level quantity. Maintain batch-wise stock and record
every stock movement in the stock ledger.

### 3.7 Reports and Dashboard

  Report               Information
  -------------------- -----------------------------------------
  Patient Report       New and existing patient registrations
  Visit Report         Daily OP visits and revisits
  Procedure Report     Procedure-wise and doctor-wise billing
  Collection Report    Collections by cash, UPI, and card
  Pharmacy Purchase    Supplier-wise purchase summary
  Pharmacy Sales       Medicine-wise and date-wise sales
  Stock Report         Current available batch-wise stock
  Expiry Report        Near-expiry and expired medicines
  Profit Report        Indicative purchase-versus-sales margin
  Outstanding Report   Patient and supplier balances

Dashboard indicators may include: - Today's new patients. - Today's
revisit count. - Total consultations. - Procedure billing total. -
Pharmacy sales total. - Pharmacy purchase total. - Total collections by
payment mode. - Low-stock and near-expiry item count. - Outstanding
patient and supplier balances.

## 4. End-to-End Patient Workflow

1.  **Patient Registration:** Search for an existing patient or register
    a new patient and generate a UHID.
2.  **Create OP Visit:** Select the patient, doctor, department, and
    visit type.
3.  **Consultation:** Record complaints, diagnosis, consultation notes,
    and prescription.
4.  **Procedure Billing:** Add required procedures and generate the
    applicable bill.
5.  **Pharmacy Sales:** Dispense prescribed medicines and deduct stock
    from the selected batches.
6.  **Payment and Receipt:** Collect payment and issue receipts. Support
    separate bills or consolidated billing according to the clinic's
    policy.
7.  **Follow-up Visit:** Retrieve the patient's history and create a new
    visit linked to the same UHID.

## 5. Suggested MySQL Database Structure

The following is a proposed logical table list. Detailed columns, data
types, constraints, indexes, and relationships should be defined during
database design.

  -----------------------------------------------------------------------
  Module                              Suggested Tables
  ----------------------------------- -----------------------------------
  Patient                             `patient_master`,
                                      `patient_address`,
                                      `patient_allergy`

  OP                                  `op_visit`, `op_consultation`,
                                      `op_diagnosis`, `op_prescription`

  Procedure                           `procedure_master`,
                                      `procedure_category`,
                                      `procedure_bill`,
                                      `procedure_bill_detail`

  Billing                             `billing_master`, `billing_detail`,
                                      `payment_transaction`,
                                      `refund_transaction`

  Pharmacy                            `medicine_master`,
                                      `medicine_category`,
                                      `manufacturer_master`

  Purchase                            `supplier_master`,
                                      `purchase_master`,
                                      `purchase_detail`,
                                      `purchase_return`

  Sales                               `pharmacy_sales`,
                                      `pharmacy_sales_detail`,
                                      `pharmacy_sales_return`

  Inventory                           `stock_batch`, `stock_ledger`,
                                      `stock_adjustment`

  Administration                      `user_master`, `role_master`,
                                      `audit_log`
  -----------------------------------------------------------------------

### Database Design Considerations

-   Use primary keys and foreign keys consistently.
-   Generate unique UHIDs, visit numbers, invoice numbers, and
    transaction references.
-   Store monetary values using suitable fixed-precision decimal types.
-   Use transactions for posting purchases, sales, payments, and stock
    movements.
-   Keep an audit trail for edits, cancellations, refunds, and stock
    adjustments.
-   Avoid deleting posted financial or inventory transactions; use
    controlled reversal or cancellation records.
-   Index commonly searched fields such as UHID, patient mobile number,
    visit date, invoice number, medicine name, and batch number.
-   Define tax handling based on applicable GST requirements and the
    clinic's accounting process.

## 6. Recommended Technology Stack

  Layer              Recommended Technology
  ------------------ --------------------------------------------
  Frontend           Next.js
  Backend            Next.js REST API
  Database           MySQL 8
  UI                 Tailwind CSS and shadcn/ui
  Authentication     Secure session or JWT-based authentication
  State Management   Redux Toolkit, where needed
  Reports            PDF and Excel export
  Deployment         Ubuntu, PM2, and Nginx

The application should use role-based access control for reception,
doctors, billing staff, pharmacists, store/purchase staff, and
administrators.

## 7. Suggested User Roles

  -----------------------------------------------------------------------
  Role                                Main Permissions
  ----------------------------------- -----------------------------------
  Administrator                       Configuration, users, roles, and
                                      full system access

  Receptionist                        Patient registration, search, and
                                      visit creation

  Doctor                              Consultation, diagnosis,
                                      prescription, and follow-up

  Billing Staff                       Procedure billing, payment
                                      collection, and receipts

  Pharmacist                          Pharmacy sales, dispensing, and
                                      sales returns

  Purchase Staff                      Suppliers, purchase invoices, and
                                      purchase returns

  Inventory Manager                   Stock verification, adjustments,
                                      and inventory reports

  Accountant                          Collection, supplier payments, and
                                      financial reports
  -----------------------------------------------------------------------

Permissions should be configurable rather than hard-coded.

## 8. Business Decisions to Confirm

The following items must be finalized before preparing the detailed
functional specification and production database schema.

### 8.1 Clinic Structure

-   Single clinic.
-   Multiple clinics or branches.

### 8.2 Billing Requirement

-   Separate consultation, procedure, and pharmacy bills.
-   One consolidated patient bill.
-   Support both separate and consolidated billing.

### 8.3 Pharmacy Operation

-   Both patient-linked prescription sales and direct counter sales.
-   Only patient prescription sales.
-   Only direct counter sales.

### 8.4 Consultation Workflow

-   Doctor consultation with diagnosis and prescription.
-   Patient registration and billing only.
-   Appointment, token, and doctor consultation workflow.

## 9. Recommended Next Deliverables

After confirming the business decisions above, prepare:

1.  Detailed functional requirements document.
2.  Screen-wise UI structure and navigation.
3.  User roles and permission matrix.
4.  Patient registration and revisit workflows.
5.  Procedure billing and payment workflows.
6.  Pharmacy purchase, sales, returns, and stock workflows.
7.  Complete MySQL schema with columns, data types, indexes, foreign
    keys, and constraints.
8.  REST API endpoint specification.
9.  Dashboard and report specifications.
10. Implementation phases and deployment plan.

------------------------------------------------------------------------

**Document status:** Initial requirements draft\
**Project:** Basic Clinic Management System\
**Scope:** Patient registration, OP visits/revisits, procedure billing,
pharmacy purchases, pharmacy sales, inventory, and reports\
**Note:** Example procedure rates are illustrative and must be confirmed
by the clinic.
