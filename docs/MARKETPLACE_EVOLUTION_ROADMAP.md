# iBUY — Marketplace Evolution Roadmap

**Document:** `docs/MARKETPLACE_EVOLUTION_ROADMAP.md`  
**Project:** iBUY Marketplace  
**Purpose:** Master roadmap and implementation tracker for evolving iBUY into a multi-store marketplace with automated commissions, seller settlements and independent financial accounting.

---

## 1. Vision

Transform iBUY into a multi-store marketplace where:

- One seller account can own and manage multiple independent stores.
- Each store maintains its own products, inventory, orders, analytics and financial records.
- Sellers receive their earnings automatically through supported payment channels.
- iBUY automatically collects its commissions.
- Every financial transaction is recorded and traceable.
- Sellers receive automated email, SMS and in-platform notifications.
- Product submission deadlines and approval workflows are enforced.
- Administrators maintain platform-wide financial and operational oversight.

### Core principle

**Independent stores. Unified marketplace. Automated financial operations. Transparent accounting.**

---

## 2. Project Status Legend

| Status      | Meaning                                                    |
| ----------- | ---------------------------------------------------------- |
| PLANNED     | Requirement documented but implementation has not started. |
| IN PROGRESS | Currently being implemented.                               |
| TESTING     | Implementation completed and undergoing verification.      |
| COMPLETED   | Tested and accepted.                                       |
| BLOCKED     | Cannot proceed because of an unresolved dependency.        |

Every major implementation must record:

- Relevant database migrations.
- Modified or created APIs.
- Frontend components and pages.
- Automated tests and results.
- Git commit or pull request.
- Production deployment status.

---

## 3. Confirmed Business Requirements

### 3.1 Multi-Store Ownership

**Status: PLANNED**

One seller account must be able to own multiple stores.

Each store must have independent:

- Store name, logo, banner and description.
- Product catalogue.
- Inventory and stock management.
- Orders and order history.
- Analytics and performance reports.
- Financial ledger.
- Payout configuration.

Seller dashboard requirements:

- Store creation and management.
- Store switching without logging out.
- Store-specific financial reports.
- Consolidated performance across all owned stores.

### 3.2 Direct Seller Settlements

**Status: PLANNED — PAYMENT PROVIDER RESEARCH REQUIRED**

Sellers should receive their earnings automatically.

Requirements:

- Support verified bank accounts and supported Mobile Money destinations.
- Automate settlements wherever the payment provider supports the required payment flow.
- Use direct split settlement where technically and commercially supported.
- Use automated post-settlement transfers where direct splitting is unavailable.
- Record settlement references and statuses.
- Automatically notify sellers of successful or failed settlements.
- Implement retry and reconciliation mechanisms for failed transfers.

**Important:** We must verify Paystack's current Ghana-specific capabilities before deciding which payment destinations support direct splitting and which require separate transfers.

Do not assume that every Mobile Money destination supports direct split settlement.

### 3.3 Automated Commission Collection

**Status: PLANNED**

iBUY must automatically collect its commission from marketplace transactions.

Requirements:

- Configurable commission percentage.
- Commission calculations at the order-item and store levels.
- Support different commission rates where future business rules require them.
- Automatically calculate seller earnings.
- Maintain platform commission records.
- Record processing fees separately.

Illustrative example:

| Description                                  |   Amount |
| -------------------------------------------- | -------: |
| Customer payment                             | GH₵1,000 |
| iBUY commission (5%)                         |    GH₵50 |
| Seller earnings before other applicable fees |   GH₵950 |

The 5% rate is illustrative, not an approved final commission rate.

### 3.4 Independent Financial Records

**Status: PLANNED**

Each store must have an independent financial ledger.

The system must maintain:

- Gross sales.
- Net sales.
- Platform commission.
- Payment processing fees.
- Discounts.
- Refunds.
- Chargebacks.
- Seller earnings.
- Pending settlements.
- Completed settlements.
- Failed settlements.
- Settlement references.

Reporting levels:

1. Store-level financial reports.
2. Seller-level consolidated financial reports.
3. Platform-wide financial reports for iBUY administrators.

Financial records must be traceable and must not be silently overwritten.

### 3.5 Automated Seller Notifications

**Status: PLANNED**

Sellers must receive notifications through:

- Email.
- SMS.
- In-platform notifications.

Important events include:

- Store registration confirmation.
- Product submission confirmation.
- Product approval.
- Product rejection.
- Product correction requests.
- Upcoming submission deadlines.
- Overdue product submissions.
- Customer orders.
- Payment confirmation.
- Successful seller settlement.
- Failed seller settlement.

### 3.6 Product Submission Deadlines

**Status: PLANNED**

The platform must support configurable product submission deadlines.

Requirements:

- Administrators configure submission deadlines.
- Sellers receive reminders before deadlines.
- The system tracks submitted, approved, rejected and overdue products.
- Rejected products can have separate correction deadlines.
- Administrators can monitor seller compliance.

Proposed reminder schedule:

| Reminder             | Timing                   |
| -------------------- | ------------------------ |
| First reminder       | 48 hours before deadline |
| Second reminder      | 24 hours before deadline |
| Final reminder       | Deadline day             |
| Overdue notification | After deadline           |

### 3.7 Cash on Delivery (COD)

**Status: PLANNED — EXISTING LOGIC MUST BE PRESERVED**

COD requires a separate financial settlement process because online split settlement cannot be applied in the same way.

Requirements:

- Customer pays the delivery person.
- Cash collection is recorded.
- Collected cash is reconciled.
- Seller earnings and platform commission are calculated.
- Seller remittance is recorded.
- COD earnings must not be marked as received before actual reconciliation and remittance.

Existing COD OTP and accounting functionality must remain operational.

---

## 4. Target Seller Dashboard

**Status: PLANNED**

The seller dashboard should contain:

1. Overview
2. My Stores
3. Products
4. Inventory
5. Orders
6. Customers
7. Analytics
8. Finances
9. Settlements and Payout Settings
10. Notifications
11. Settings

The dashboard must support switching between individual stores and viewing consolidated seller performance.

---

## 5. Target Administrator Dashboard

**Status: PLANNED**

Administrators need platform-wide oversight.

Required capabilities:

- View and manage stores.
- Review seller applications.
- Approve, reject or request product corrections.
- Configure commission rates.
- Configure product submission deadlines.
- Monitor seller settlements.
- Reconcile payment transactions.
- Review refunds and chargebacks.
- Monitor platform-wide revenue.
- Generate financial reports.
- Access financial audit trails.

Existing role-based permissions must be preserved and extended where necessary.

---

## 6. Implementation Phases

Implementation must proceed incrementally. Each phase must be tested before moving to the next.

### Phase 1 — Research and Architecture

**Status: PLANNED**

Tasks:

- [ ] Review the existing Prisma database schema.
- [ ] Review current seller, store and membership relationships.
- [ ] Review existing order and payment architecture.
- [ ] Review existing financial accounting implementation.
- [ ] Review Paystack split payments and subaccounts.
- [ ] Verify Ghana bank settlement capabilities.
- [ ] Verify Ghana Mobile Money transfer capabilities.
- [ ] Research Paystack fees and settlement requirements.
- [ ] Define the commission calculation architecture.
- [ ] Define the multi-store financial architecture.
- [ ] Document unresolved business decisions.

**Completion condition:** An approved technical architecture that fits the existing iBUY codebase.

### Phase 2 — Multi-Store Database Architecture

**Status: PLANNED**

Tasks:

- [ ] Design multi-store ownership relationships.
- [ ] Support multiple stores per seller.
- [ ] Establish store-specific financial records.
- [ ] Establish store-specific payout configurations.
- [ ] Review product-to-store relationships.
- [ ] Review order-to-store relationships.
- [ ] Create necessary Prisma migrations.
- [ ] Add database indexes and constraints.
- [ ] Test data integrity and access isolation.

**Completion condition:** One seller can own multiple independent stores without compromising existing marketplace data.

### Phase 3 — Seller Dashboard and Store Management

**Status: PLANNED**

Tasks:

- [ ] Build the My Stores section.
- [ ] Implement store creation.
- [ ] Implement store switching.
- [ ] Implement store profile management.
- [ ] Implement store-specific product management.
- [ ] Implement store-specific inventory.
- [ ] Implement store-specific order management.
- [ ] Implement consolidated seller reporting.

**Completion condition:** Sellers can independently manage multiple stores through one account.

### Phase 4 — Commission and Financial Ledger

**Status: PLANNED**

Tasks:

- [ ] Design the financial ledger architecture.
- [ ] Implement configurable commission rates.
- [ ] Calculate commission per store and order item.
- [ ] Record gross and net sales.
- [ ] Record payment processing fees.
- [ ] Record discounts and refunds.
- [ ] Record seller earnings.
- [ ] Record settlement obligations.
- [ ] Implement financial reconciliation.
- [ ] Add financial audit trails.
- [ ] Implement idempotent financial operations.

**Completion condition:** Every financial transaction can be independently traced and reconciled.

### Phase 5 — Automated Payment and Seller Settlements

**Status: PLANNED**

Tasks:

- [ ] Implement payment-provider integration architecture.
- [ ] Configure supported seller payout destinations.
- [ ] Implement direct split settlement where supported.
- [ ] Implement automated transfers where direct splitting is unavailable.
- [ ] Implement settlement status tracking.
- [ ] Implement failed settlement handling.
- [ ] Implement safe retry mechanisms.
- [ ] Implement payment reconciliation.
- [ ] Implement seller settlement notifications.
- [ ] Test payment and settlement webhooks.

**Completion condition:** Eligible seller earnings are settled automatically, with accurate records and failure handling.

### Phase 6 — COD Financial Reconciliation

**Status: PLANNED**

Tasks:

- [ ] Review existing COD implementation.
- [ ] Preserve existing OTP verification.
- [ ] Record COD collections.
- [ ] Reconcile collected cash.
- [ ] Calculate platform commission.
- [ ] Calculate seller remittances.
- [ ] Record completed remittances.
- [ ] Add COD reconciliation reports.

**Completion condition:** COD financial transactions are accurately recorded without incorrectly marking unpaid seller earnings as settled.

### Phase 7 — Product Approval and Deadline Automation

**Status: PLANNED**

Tasks:

- [ ] Implement configurable product submission deadlines.
- [ ] Implement product approval workflows.
- [ ] Implement product rejection and correction workflows.
- [ ] Implement correction deadlines.
- [ ] Implement automated reminder scheduling.
- [ ] Implement overdue notifications.
- [ ] Implement seller compliance monitoring.
- [ ] Implement administrative deadline management.

**Completion condition:** Product submission, approval and deadline management operate reliably.

### Phase 8 — Email, SMS and In-Platform Notifications

**Status: PLANNED**

Tasks:

- [ ] Review existing email infrastructure.
- [ ] Review available SMS provider integrations.
- [ ] Implement notification templates.
- [ ] Implement email notifications.
- [ ] Implement SMS notifications.
- [ ] Implement in-platform notifications.
- [ ] Implement notification delivery tracking.
- [ ] Implement failure handling.
- [ ] Prevent duplicate notifications.

**Completion condition:** Important seller events trigger reliable and traceable notifications.

### Phase 9 — Analytics and Financial Reporting

**Status: PLANNED**

Tasks:

- [ ] Build store-level financial dashboards.
- [ ] Build seller-level consolidated dashboards.
- [ ] Build platform-wide financial dashboards.
- [ ] Add sales reports.
- [ ] Add commission reports.
- [ ] Add settlement reports.
- [ ] Add COD reconciliation reports.
- [ ] Add export functionality where appropriate.

**Completion condition:** Sellers and administrators can access accurate financial information at their respective permission levels.

### Phase 10 — Security, Testing and Production Readiness

**Status: PLANNED**

Tasks:

- [ ] Test multi-store authorization.
- [ ] Test financial calculations.
- [ ] Test payment webhooks.
- [ ] Test settlement idempotency.
- [ ] Test settlement failures and retries.
- [ ] Test refund and chargeback handling.
- [ ] Test COD reconciliation.
- [ ] Test notification delivery.
- [ ] Test deadline automation.
- [ ] Run TypeScript checks.
- [ ] Run the complete Vitest suite.
- [ ] Run Prisma validation.
- [ ] Run production build.
- [ ] Review database migrations.
- [ ] Verify production deployment.
- [ ] Perform end-to-end marketplace testing.

**Completion condition:** All critical workflows pass testing and are verified in production.

---

## 7. Business Decisions Still Requiring Confirmation

These are deliberately marked as pending. They must not be treated as finalized until explicitly approved.

| Decision            | Proposed direction                                                                    | Status  |
| ------------------- | ------------------------------------------------------------------------------------- | ------- |
| Product approval    | Admin approval initially; trusted sellers may receive privileges later                | PENDING |
| Missed deadlines    | Warnings followed by possible store visibility restrictions                           | PENDING |
| Payout destinations | Allow shared or store-specific payout destinations                                    | PENDING |
| Commission model    | Percentage-based commission initially                                                 | PENDING |
| Processing fees     | Decide whether seller, iBUY or both bear the fees                                     | PENDING |
| Settlement timing   | Define settlement eligibility, including delivery and return considerations           | PENDING |
| Store creation      | Self-service creation subject to verification                                         | PENDING |
| Refund recovery     | Define how already-settled seller earnings are recovered after refunds or chargebacks | PENDING |

No implementation should silently assume these decisions have been approved.

---

## 8. Technical and Financial Integrity Rules

The following rules apply throughout implementation:

1. Never delete or weaken existing financial accounting without an approved replacement.
2. Never mark a seller settlement as completed without provider confirmation or verified reconciliation.
3. Never process the same payment or settlement twice.
4. Use unique transaction references.
5. Preserve payment and settlement audit trails.
6. Validate webhook signatures.
7. Enforce role-based authorization on every sensitive API.
8. Keep each store's financial records isolated.
9. Keep seller consolidated reporting separate from store-level reporting.
10. Preserve existing checkout, Paystack, COD, refund and order workflows.
11. Do not assume direct Mobile Money splitting is supported without verification.
12. Test every database migration before production deployment.
13. Do not expose sensitive payout information to unauthorized users.
14. Maintain accurate financial records for refunds, chargebacks and failed settlements.

---

## 9. Existing iBUY Systems to Protect

Before changing existing functionality, review and preserve:

- Authentication and authorization.
- Seller applications and verification.
- Seller dashboard.
- Product catalogue.
- Inventory management.
- Cart and checkout.
- Paystack payment integration.
- COD and OTP verification.
- Order management.
- Refund management.
- Financial accounting.
- Platform settings.
- Admin dashboard.
- Existing automated tests.

New functionality must integrate with these systems rather than unnecessarily replacing them.

---

## 10. Implementation Progress Log

Record significant milestones here.

| Date       | Phase   | Work completed                        | Tests   | Commit / PR | Deployment |
| ---------- | ------- | ------------------------------------- | ------- | ----------- | ---------- |
| 2026-12-04 | Roadmap | Created marketplace evolution roadmap | Pending | Pending     | Pending    |

### Change Log

| Date       | Change                  | Reason                                    |
| ---------- | ----------------------- | ----------------------------------------- |
| 2026-12-04 | Initial roadmap created | Establish a permanent implementation plan |

---

## 11. Working Agreement

We will implement this roadmap one phase at a time.

For every implementation:

1. Inspect the existing code before modifying it.
2. Understand existing database relationships and business logic.
3. Agree on the proposed implementation.
4. Make focused changes.
5. Validate Prisma where applicable.
6. Run TypeScript checks.
7. Run relevant tests.
8. Run the complete test suite.
9. Run the production build.
10. Review changes before committing.
11. Merge and deploy only with authorization.
12. Update this roadmap with the actual results.

**Do not mark a feature COMPLETED merely because its code has been written. It must be tested and verified.**

---

## 12. Final Objective

Build iBUY into a scalable, financially transparent, multi-store marketplace.

The intended operating model is:

**Seller Account → Multiple Stores → Independent Store Operations → Marketplace Orders → Automated Commission → Seller Settlements → Independent Financial Records → Consolidated Reporting.**

iBUY should become more than a platform where sellers list products. It should become an intelligent marketplace infrastructure that manages commerce, financial operations, seller relationships and marketplace accountability.
