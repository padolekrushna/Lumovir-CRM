# LUMOVIR CRM / ERP — ERPNext-Reference Audit & Event Matrix

**Audit Date:** 2026-12-19  
**Scope:** Full backend, database schema, Supabase sync, API routes, and Owner / Service Centre UI flows.  
**Reference Repositories (Concepts Only — Zero Code Copied):**
- **ERPNext** (`frappe/erpnext`): `Stock Ledger Entry`, `Stock Entry` (Material Receipt / Issue / Transfer), `Bin`, `Batch`, `Serial No`, `Purchase Receipt`, `Purchase Invoice` (incl. `is_return` / Debit Note), `Sales Invoice` (incl. `is_return` / Credit Note), `Quality Inspection`, `Warranty Claim`, `Stock Reconciliation`.
- **Frappe Framework** (`frappe/frappe`): Document lifecycle (`draft` / `submitted` / `cancelled`), reversal audit trail, idempotent submission semantics, role-based server-side permission checks.
- **India Compliance** (`resilient-tech/india-compliance`): GST breakup (`CGST+SGST` / `IGST` / `None`), Debit/Credit Note separation between tax/value reversal and physical stock movement (`update_stock` flag).
- **Frappe Helpdesk** (`frappe/helpdesk`): Ticket routing by territory/PIN, SLA deadline timers, escalation alerts, reassignment audit history.

> **Licensing Notice:** No GPL code from ERPNext/Frappe was copied. All concepts are independently implemented in TypeScript/Express using the repository's existing architecture.

---

## 1. Current Architecture & Source of Truth

| Entity | Primary Store (`src/store.ts`) | Supabase Table (`supabase/schema.sql`) | Canonical Domain Service | Notes |
|---|---|---|---|---|
| Catalogue (Product / Range / Model / Part) | `db.products`, `db.ranges`, `db.models`, `db.parts` | `products`, `product_ranges`, `product_models`, `parts` | `src/logic.ts` | Single source of truth for Owner & Centre |
| Serial Batches & Serials | `db.serialBatches`, `db.serials`, `db.serialSequences` | `serial_batches`, `serials`, `serial_sequences` | `generateSerialBatchAtomic()` | Global unique `serial_no` enforced |
| Stock Ledger (NEW) | `db.stockLedger` | `stock_ledger_entries` | `src/erpLedger.ts` | Immutable append-only signed movements |
| Warehouse / Finished / Centre / Tech Stock | `db.warehouseStock`, `db.finishedStock`, `db.centreStock`, `db.techStock` | `warehouse_stock`, `finished_goods_stock`, `centre_stock`, `technician_stock` | `src/logic.ts` + `src/erpLedger.ts` | Reconciled against `stockLedger` |
| Stock Requests & Challans | `db.stockRequests`, `db.challans`, `db.discrepancyReports` | `stock_requests`, `challans`, `discrepancy_reports` | `centreTechStockPayReportRoutes.ts` + `src/logic.ts` | Tracks `in_transit` cleanly |
| Batch Receipts / QC (NEW) | `db.batchReceipts` | `batch_receipts` | `src/erpLedger.ts` | OEM serial receipt verification |
| Supplier / OEM Claims (NEW) | `db.supplierClaims` | `supplier_claims` | `src/erpLedger.ts` | Defective -> OEM claim -> outcome |
| Purchases & Vendors | `db.vendors`, `db.purchaseInvoices`, `db.purchaseItems`, `db.purchasePayments` | `vendors`, `purchase_invoices`, `purchase_items`, `purchase_payments` | `src/logic.ts` | Edits post reversal + repost SLEs |
| Sales & Invoices | `db.salesInvoices`, `db.salesItems`, `db.salesPayments` | `sales_invoices`, `sales_items`, `sales_payments` | `src/logic.ts` | Dealer / Centre / Direct |
| Credit & Debit Notes | `db.creditNotes`, `db.creditNoteItems`, `db.debitNotes`, `db.debitNoteItems` | `credit_notes`, `credit_note_items`, `debit_notes`, `debit_note_items` | `src/logic.ts` | Supports `update_stock` separation |
| Warranties | `db.warranties` | `warranties` | `src/logic.ts` | Model-level warranty periods |
| Complaints, Visits, Reports, Replacements | `db.complaints`, `db.complaintEvents`, `db.serviceReports`, `db.partUsages`, `db.replacements` | matching tables | `src/logic.ts` + routes | Unified across Owner / Centre / Tech |
| Centre Service Payments | `db.payments` | `payments` | `computeCentrePaymentSummaries()` | One payment record per `complaint_id` |

---

## 2. Current Domain Flow Summary

1. **Catalogue**: `Product (2-letter)` -> `Range (2-letter)` -> `Model (unique code + model warranties)` -> `Spare Parts (qty-only)`.
2. **Batch & Serial Allocation**: Owner selects Model + Mfg Date + Qty -> `generateSerialBatchAtomic()` reserves unique serials -> Excel/CSV OEM export -> (NEW) `BatchReceipt` verifies arrived serials into Good vs Quarantine/Defective.
3. **Purchase**: Vendor -> Purchase Bill (`cgst_sgst`/`igst`/`none`, optional initial payment, optional batch generation) -> Stock enters `owner_good` -> Debit Note reverses payable + optional stock.
4. **Sales**: Buyer (`dealer`/`centre`/`direct`) -> Sales Invoice (optional serial/batch attach; optional Centre stock credit) -> Stock exits `owner_good` -> Credit Note reverses receivable + optional stock.
5. **Custody Chain**: `owner_good` -> (`stock_request` / `transfer challan` -> `in_transit`) -> `centre_good` -> `tech_good` -> fitted on complaint -> defective collected to `tech_defective` -> `centre_defective` -> (`return challan` -> `in_transit`) -> `owner_defective` -> (`supplier_claim` -> `oem_claim_transit`) -> replaced / repaired / credited / rejected / scrapped.
6. **Warranty & Complaint**: Serial lookup -> Warranty registration (enforces model warranties + duplicate guard) -> Complaint auto-routed by PIN -> Technician assigned -> Diagnosis / Replacement decision -> Multi-spare deduction -> Service report -> Happy Code / authorized direct close -> Single payment record created.

---

## 3. Audit Findings & Bug/Gap Table

| ID | Severity | Finding | Evidence (File / Route) | Root Cause | ERPNext Reference | Fix Implemented | Proof Test |
|---|---|---|---|---|---|---|---|
| AUD-01 | **P0** | No immutable Stock Ledger; balances mutated directly in place | `src/logic.ts` (`warehouseStock`, `centreStock`, `techStock`, `finishedStock`) | Direct `+=` / `-=` mutations without signed source-document ledger rows | `Stock Ledger Entry` & `Bin` reconciliation | Added `db.stockLedger`, `recordStockLedger()`, `recordWarehouseTransfer()`, and `buildStockReconciliationReport()` | Acceptance Test 15 |
| AUD-02 | **P0** | Cancelled Transfer Challan left `StockRequest` as `'dispatched'`, allowing phantom stock receipt on `/confirm-receipt` | `src/routes/centreTechStockPayReportRoutes.ts` (`POST /challans/:cid/cancel`, `POST /requests/:rid/confirm-receipt`) | Cancel restored `wh.good_qty` without cancelling the linked `stock_request` or tracking `in_transit` | `Stock Entry: Material Transfer` (in-transit warehouse & linked doc cancellation) | Dispatch moves `owner_good -> in_transit`; cancel restores `in_transit -> owner_good` and sets `request.status = 'cancelled'`; confirm-receipt validates `0 <= received_qty <= r.qty` | Acceptance Test 11 & 12 |
| AUD-03 | **P0** | Confirmed Return Challan could be silently cancelled without reversing stock; Cancelled Return Challan could be confirmed to mint phantom Owner stock | `src/routes/centreTechStockPayReportRoutes.ts` (`POST /challans/:cid/cancel`, `POST /challans/:cid/confirm`) | Missing `c.status === 'cancelled'` check on confirm; cancel only reversed `status === 'created'` | Frappe Document lifecycle (`submitted`/`cancelled` strict transitions) | Block confirming cancelled challans (`409`); reverse `owner` & `centre` stock atomically when cancelling confirmed return challan | Acceptance Test 12 |
| AUD-04 | **P0** | Debit Note silent `Math.max(0)` clamp + full-qty reversal created phantom stock (`+8` units if qty 10 issued against 2 on hand and then cancelled) | `src/logic.ts` (`applyDebitNoteStock`, `reverseDebitNoteStock`, `createDebitNote`) | No available-stock check and no purchase-bill eligible-qty check before applying debit note | `Purchase Invoice` Return / Debit Note qty validation | Enforce stock availability (`409`), validate `qty <= billQty - priorReturnedQty` when linked to `purchase_id`, and support `update_stock` flag | Acceptance Test 10 |
| AUD-05 | **P0** | Credit Note silently clamped centre deduction (`Math.min`) while adding full `item.qty` to Owner warehouse | `src/logic.ts` (`applyCreditNoteStock`, `reverseCreditNoteStock`) | Asymmetric source deduction vs destination credit created stock out of thin air | `Sales Invoice` Return / Credit Note + `update_stock` separation | Support `update_stock` flag (default `true`); validate centre stock when centre returns physical goods; record exact double-entry SLEs | Acceptance Test 9 |
| AUD-06 | **P1** | No Idempotency-Key protection on state-changing APIs | `src/app.ts`, `frontend/js/api.js` | Double-clicks/network retries re-execute `POST` invoices, receipts, payments, transfers | Frappe atomic `submit()` / idempotency guard | Added server-side `Idempotency-Key` / `X-Idempotency-Key` middleware in `src/app.ts` caching status & response body (24h TTL) | Acceptance Test 11 |
| AUD-07 | **P1** | No OEM Batch Receipt / Serial Verification (accepted vs rejected/quarantine) | `src/logic.ts`, `src/routes/ownerRoutes.ts` | Serials were marked `'active'` at generation time with no arrival QC/verification record | `Purchase Receipt` + `Quality Inspection` + Rejected Warehouse | Added `BatchReceipt` + `verifyBatchReceipt()` checking duplicates, missing, extra, wrong-model, already-received serials | Acceptance Test 2 & 3 |
| AUD-08 | **P1** | No Supplier/OEM Defective Claim workflow | `src/logic.ts`, `src/store.ts` | Defective custody stopped at `owner_defective` with no OEM dispatch or outcome settlement tracking | `Warranty Claim` + `Stock Entry` to Supplier Claim Transit | Added `SupplierClaim`, `createSupplierClaim()`, `resolveSupplierClaimOutcome()` (`replaced`/`repaired`/`credited`/`rejected`/`scrapped`) preventing double settlement | Acceptance Test 7 & 8 |
| AUD-09 | **P1** | Replacement approval used ad-hoc `nextSerial()` without ledger entries or batch `seq_start`/`seq_end` | `src/routes/ownerRoutes.ts` (`POST /replacements/:rid/approve`) | Bypassed canonical stock ledger tracking | `Stock Entry` + `Serial No` lifecycle | Recorded SLE entries on replacement approval and populated `seq_start`/`seq_end` | Acceptance Test 6 |
| AUD-10 | **P1** | Missing UI & API panels for Stock Ledger, Reconciliation Exceptions, Receivable/Payable Check, Defective Ageing & OEM Claims | `frontend/js/app.js` | No operational audit screen for Owner or read-only ledger for Service Centre | `Stock Ledger`, `Stock Balance`, `Stock Reconciliation` | Added `/api/v1/erp/*` endpoints + Owner `Stock Ledger & Reconcile` view + Centre read-only `My Stock Ledger` view | Acceptance Test 14 & 15 |
| AUD-11 | **P1** | `updatePurchaseInvoice` / `updateSalesInvoice` edited stock without reversal/repost ledger history | `src/logic.ts` | Edits modified balances directly without trail of reversed vs new quantities | Cancel + Amend SLE pattern | Post reversal SLEs for old lines and repost SLEs for updated lines | Acceptance Test 12 & 15 |
| AUD-12 | **P2** | `supabase/schema.sql` missing `stock_ledger_entries`, `batch_receipts`, `supplier_claims` | `supabase/schema.sql`, `src/db/supabaseSync.ts` | Newly added canonical ERP tables needed additive SQL definitions | Database schema parity | Added backward-compatible `CREATE TABLE IF NOT EXISTS` statements + optional sync tables | Schema parity check |

---

## 4. Documented Business Rule Conflicts & Safe Defaults

| Topic | ERPNext Default | LUMOVIR Approved Rule (Wins) | How Implemented |
|---|---|---|---|
| Serial sequence scope | Continuous counter per Item/Series across dates | Daily `mfg_yymmdd`-scoped sequence per `(model_id, series, mfg_yymmdd)` (verified in `src/inventory.test.ts`) | Kept daily scope as default; setting `continuous_per_model_serial_seq` documented for optional future switch |
| Purchase / Sales Bill Edits | Immutable after Submit (Cancel + Amend only) | Owner can edit existing Purchase Bills, Sales Invoices, Credit Notes, Debit Notes directly (prior approved request) | Preserved direct edit UX while posting reversal + repost SLEs so ledger remains 100% immutable and auditable |
| Defective stock valuation | Full item valuation unless separate rejected valuation rate set | Defective stock should not automatically carry full good-stock price | Added setting `defective_valuation_mode` (`'zero'` default, `'scrap'`, or `'full'`); flagged for Owner/accountant confirmation |
| Credit / Debit Note stock link | Separate `update_stock` checkbox (default `0`) | Existing bills/notes historically expected stock to update automatically | Added `update_stock?: boolean` defaulting to `true` for backward compatibility; pass `false` for pure money/tax adjustments |
| Centre Service Fee Split | Configurable accounting entries | Zero deduction policy: 100% complaint fee goes to Service Centre | Preserved in `computePaymentSplit()` & `reconcilePaymentsAndStock()` |
| Vendor Payment Workflow | Mandatory Purchase Order -> GRN -> Invoice -> Payment | Optional vendor billing/payment fields | Kept `initial_payment` and `purchase_id` optional so stock/document tracking never blocks |

---

## 5. Mandatory Stock & Accounting Event Matrix

| Action | Source Document | Stock Ledger Entry (SLE) | Warehouse Effect | Serial Status Effect | Accounting / Outstanding Effect | Complaint Status Effect | Dashboard Effect |
|---|---|---|---|---|---|---|---|
| Generate Serial Batch | `SerialBatch` | None (reserved only unless received) | None | Created as `active` (`inspection_status: reserved`) | None | None | Batch & reserved serial count ↑ |
| Verify Batch Receipt (QC) | `BatchReceipt` | `accepted` -> `+owner_good`; `rejected` -> `+owner_quarantine` | Good stock ↑ (if not already added by bill); Quarantine/Defective ↑ | `accepted` / `rejected` / `quarantine` | None | None | Available vs Quarantine counts sync |
| Purchase Bill (Parts / Finished) | `PurchaseInvoice` | `+qty` -> `owner_good` | `warehouseStock.good_qty` or `finishedStock.good_qty` ↑ | Optional batch generated & linked to `purchase_invoice_id` | Vendor payable ↑; `paid_amount` / `payment_status` updated | None | Owner Purchase Due, Inventory, Ledger sync |
| Purchase Bill Edit | `PurchaseInvoice` (Reversal + Repost) | `-oldQty` (`purchase_edit_reversal`) then `+newQty` (`purchase_invoice`) | Net delta applied atomically | Unsold batch guard on qty decrease | Payable recomputed | None | Ledger, Inventory, Purchase Due sync |
| Debit Note (`update_stock=true`) | `DebitNote` | `-qty` from `owner_good` or `owner_defective` | WH Good/Defective or Finished Good/Defective ↓ | None (qty validated vs stock & linked bill) | Vendor payable ↓ (`recomputePurchaseBillPaymentState`) | None | Payable, WH stock & Ledger sync |
| Debit Note (`update_stock=false`) | `DebitNote` | None (money/tax only) | None | None | Vendor payable ↓ | None | Payable sync only; stock untouched |
| Debit Note Cancel | `DebitNote` (Reversal) | `+qty` (`debit_note_reversal`) if original moved stock | Restores exact deducted qty | None | Vendor payable restored ↑ | None | Payable, WH stock & Ledger sync |
| Sales Invoice (Dealer/Centre/Direct) | `SalesInvoice` | `-qty` `owner_good` (+ `+qty` `centre_good` if `credit_centre_stock`) | WH/Finished Good ↓; Centre Good ↑ if credited | Attached serials linked to `sales_invoice_id` & `dealer_id` | Receivable ↑; `paid_amount` / `payment_status` updated | None | Sales Due, WH, Centre stock & Ledger sync |
| Credit Note (`update_stock=true`) | `CreditNote` | `-qty` `centre_good`/`centre_defective` (if centre) + `+qty` `owner_good`/`owner_defective` | WH ↑; Centre ↓ (if centre return) | None | Receivable ↓ | None | Owner & Centre stock + Ledger sync |
| Credit Note (`update_stock=false`) | `CreditNote` | None (money/tax only) | None | None | Receivable ↓ | None | Financial credit only; stock untouched |
| Credit Note Request (Centre) | `CreditNote` (`pending_approval`) | None until Owner approves | None until approved | None | None until approved | None | Alert shown to Owner; Centre sees Pending |
| Stock Request Dispatch | `StockRequest` + `Challan` | `-qty` `owner_good`, `+qty` `in_transit` | WH Good ↓ | None | None | None | In-transit visible; not double-counted |
| Stock Request Confirm Receipt | `StockRequest` + `Challan` | `-qty` `in_transit`, `+recv` `centre_good` (variance -> discrepancy) | Centre Good ↑; shortage logged in discrepancy | None | None | None | Owner & Centre stock agree |
| Transfer Challan Cancel (Dispatched) | `Challan` + `StockRequest` | `-qty` `in_transit`, `+qty` `owner_good` | WH Good restored ↑ | None | None | None | Request set `cancelled`; prevents phantom receipt |
| Issue Good WH -> Centre | `Challan` | `-qty` `owner_good`, `+qty` `centre_good` | WH Good ↓, Centre Good ↑ | None | None | None | Both Owner & Centre update atomically |
| Issue Good Centre -> Tech | `TechnicianStock` | `-qty` `centre_good`, `+qty` `tech_good` | Centre Good ↓, Tech Good ↑ | None | None | None | Centre & Tech custody match |
| Spare Part Used on Complaint | `PartUsage` | `-qty` `tech_good` or `centre_good`; optional `+qty` `tech_defective`/`centre_defective` | Source Good ↓; Defective ↑ if collected | Linked via `complaint_id` | Pending complaint `spare_part_deduction` recomputed | Event added | Centre/Tech stock & Centre Balance sync |
| Tech Return Defective -> Centre | `TechnicianStock` | `-qty` `tech_defective` (or `tech_good`), `+qty` `centre_defective` | Tech ↓, Centre Defective ↑ | None | None | None | Pending defective with Tech ↓ |
| Centre Return Defective -> Owner | `Challan` (`return`) | `-qty` `centre_defective`, `+qty` `owner_defective` | Centre Defective ↓, WH Defective ↑ | None | None | None | Centre Defective & WH Defective sync |
| Return Challan Cancel (Confirmed) | `Challan` (`return`) | `-qty` `owner_defective`/`owner_good`, `+qty` `centre_defective`/`centre_good` | Exact reversal of both sides | None | None | None | Reconciles both Owner & Centre |
| Supplier/OEM Claim Dispatch | `SupplierClaim` | `-qty` `owner_defective`, `+qty` `oem_claim_transit` | WH Defective ↓ | Linked serials/complaints recorded | None | None | OEM Claim Ageing updates |
| Supplier/OEM Claim Outcome | `SupplierClaim` | `-qty` `oem_claim_transit`, `+qty` (`owner_good` / `owner_quarantine` / `owner_scrap` / `vendor_external`) | Target bucket updated once | Optional replacement ref | Optional linked Debit Note if `credited` | None | Pending claim qty ↓; prevents double settlement |
| Unit Replacement Approved | `Replacement` | Record `customer_sold` new serial + `owner_defective` note | Serial swapped | Old serial `cancelled`; new serial `registered` + warranty copied | None | Advances to `in_progress`, event `Replacement Approved` | Owner & Centre see identical status |
| Complaint Closure (Happy Code / Override) | `Complaint` + `Payment` | None (parts already deducted) | None | None | Single `Payment` created/updated per `complaint_id` | `closed` | Owner/Centre balance & counts match |
| Safe Backfill Opening Ledger | `reconciliation_adjustment` | `+qty` (`opening_balance` -> current warehouse/centre/tech/finished) | Balances unchanged (only ledger initialized) | None | None | None | Reconciliation exceptions cleared safely |
