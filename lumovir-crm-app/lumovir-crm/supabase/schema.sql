-- ============================================================================
-- LUMOVIR Warranty & Service Management CRM — schema.sql
-- Supabase Postgres. Run FIRST in the Supabase SQL editor, then seed.sql,
-- then storage.sql. Pure SQL only (no psql meta-commands).
-- Source of truth: ../hidden_files/contract.md (table/column names, ID
-- formats, enums and business rules follow it exactly).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Products & models
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS products (
    id                          SERIAL PRIMARY KEY,
    code                        VARCHAR(10) NOT NULL UNIQUE,
    name                        VARCHAR(100) NOT NULL,
    default_warranty_months     INTEGER NOT NULL DEFAULT 24 CHECK (default_warranty_months > 0),
    motor_warranty_months       INTEGER CHECK (motor_warranty_months IS NULL OR motor_warranty_months > 0),
    electrical_warranty_months  INTEGER CHECK (electrical_warranty_months IS NULL OR electrical_warranty_months > 0),
    active                      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS models (
    id                          SERIAL PRIMARY KEY,
    product_id                  INTEGER NOT NULL REFERENCES products(id),
    code                        VARCHAR(20) NOT NULL UNIQUE,
    name                        VARCHAR(120) NOT NULL,
    series                      VARCHAR(2) NOT NULL CHECK (series IN ('PR', 'SG')),
    size                        VARCHAR(50),
    colour                      VARCHAR(50),
    warranty_months             INTEGER CHECK (warranty_months IS NULL OR warranty_months > 0),
    motor_warranty_months       INTEGER CHECK (motor_warranty_months IS NULL OR motor_warranty_months > 0),
    electrical_warranty_months  INTEGER CHECK (electrical_warranty_months IS NULL OR electrical_warranty_months > 0),
    active                      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_models_product_id ON models(product_id);

-- ----------------------------------------------------------------------------
-- Dealers, centres, PIN mappings
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dealers (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(120) NOT NULL,
    mobile      VARCHAR(15) NOT NULL,
    shop_name   VARCHAR(150) NOT NULL,
    district    VARCHAR(100) NOT NULL,
    city        VARCHAR(100) NOT NULL,
    pin_code    VARCHAR(10) NOT NULL,
    address     TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (name, city)
);
CREATE INDEX IF NOT EXISTS idx_dealers_pin_code ON dealers(pin_code);
CREATE INDEX IF NOT EXISTS idx_dealers_city ON dealers(city);

CREATE TABLE IF NOT EXISTS centres (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(150) NOT NULL,
    city        VARCHAR(100) NOT NULL,
    district    VARCHAR(100) NOT NULL,
    state       VARCHAR(100) NOT NULL DEFAULT 'Maharashtra',
    pin_code    VARCHAR(10) NOT NULL,
    address     TEXT NOT NULL,
    mobile      VARCHAR(15) NOT NULL,
    email       VARCHAR(150),
    active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_centres_city ON centres(city);
CREATE INDEX IF NOT EXISTS idx_centres_pin_code ON centres(pin_code);

CREATE TABLE IF NOT EXISTS pin_mappings (
    id              SERIAL PRIMARY KEY,
    pin_code        VARCHAR(10) NOT NULL UNIQUE,
    centre_id       INTEGER NOT NULL REFERENCES centres(id),
    distance_band   VARCHAR(10) NOT NULL CHECK (distance_band IN ('local', 'outside', 'far')),
    active          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pin_mappings_centre_id ON pin_mappings(centre_id);
CREATE INDEX IF NOT EXISTS idx_pin_mappings_pin_code ON pin_mappings(pin_code);

-- ----------------------------------------------------------------------------
-- Parts & stock (warehouse + centre)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS parts (
    id          SERIAL PRIMARY KEY,
    code        VARCHAR(20) NOT NULL UNIQUE,
    name        VARCHAR(150) NOT NULL,
    category    VARCHAR(100) NOT NULL,
    unit        VARCHAR(20) NOT NULL DEFAULT 'pcs',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS warehouse_stock (
    part_id         INTEGER PRIMARY KEY REFERENCES parts(id),
    good_qty        INTEGER NOT NULL DEFAULT 0 CHECK (good_qty >= 0),
    defective_qty   INTEGER NOT NULL DEFAULT 0 CHECK (defective_qty >= 0),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS warehouse_purchases (
    id              SERIAL PRIMARY KEY,
    part_id         INTEGER NOT NULL REFERENCES parts(id),
    qty_good        INTEGER NOT NULL DEFAULT 0 CHECK (qty_good >= 0),
    qty_defective   INTEGER NOT NULL DEFAULT 0 CHECK (qty_defective >= 0),
    entered_by      VARCHAR(150) NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_warehouse_purchases_part_id ON warehouse_purchases(part_id);

CREATE TABLE IF NOT EXISTS centre_stock (
    centre_id       INTEGER NOT NULL REFERENCES centres(id),
    part_id         INTEGER NOT NULL REFERENCES parts(id),
    good_qty        INTEGER NOT NULL DEFAULT 0 CHECK (good_qty >= 0),
    defective_qty   INTEGER NOT NULL DEFAULT 0 CHECK (defective_qty >= 0),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (centre_id, part_id)
);
CREATE INDEX IF NOT EXISTS idx_centre_stock_part_id ON centre_stock(part_id);

-- ----------------------------------------------------------------------------
-- Staff users & OTPs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS staff_users (
    id              SERIAL PRIMARY KEY,
    name            VARCHAR(150) NOT NULL,
    email           VARCHAR(150) NOT NULL UNIQUE,
    mobile          VARCHAR(15) NOT NULL,
    password_hash   TEXT NOT NULL,
    role            VARCHAR(20) NOT NULL CHECK (role IN ('owner', 'centre_admin', 'technician', 'customer_care', 'customer')),
    centre_id       INTEGER REFERENCES centres(id),
    is_blocked      BOOLEAN NOT NULL DEFAULT FALSE,
    totp_secret     TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_staff_users_centre_id ON staff_users(centre_id);
CREATE INDEX IF NOT EXISTS idx_staff_users_role ON staff_users(role);
CREATE INDEX IF NOT EXISTS idx_staff_users_mobile ON staff_users(mobile);

CREATE TABLE IF NOT EXISTS staff_otps (
    id          SERIAL PRIMARY KEY,
    staff_id    INTEGER NOT NULL REFERENCES staff_users(id),
    otp_hash    TEXT NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    used        BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_staff_otps_staff_id ON staff_otps(staff_id);

-- ----------------------------------------------------------------------------
-- Customers
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customers (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(150) NOT NULL,
    mobile      VARCHAR(15) NOT NULL,
    house       VARCHAR(200),
    area        VARCHAR(200),
    city        VARCHAR(100) NOT NULL,
    district    VARCHAR(100) NOT NULL,
    state       VARCHAR(100) NOT NULL DEFAULT 'Maharashtra',
    pin_code    VARCHAR(10) NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_customers_mobile ON customers(mobile);
CREATE INDEX IF NOT EXISTS idx_customers_pin_code ON customers(pin_code);

-- ----------------------------------------------------------------------------
-- Serial batches, serials, serial sequences
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS serial_batches (
    id          SERIAL PRIMARY KEY,
    batch_no    VARCHAR(20) NOT NULL UNIQUE,
    model_id    INTEGER NOT NULL REFERENCES models(id),
    series      VARCHAR(2) NOT NULL CHECK (series IN ('PR', 'SG')),
    mfg_date    DATE NOT NULL,
    quantity    INTEGER NOT NULL CHECK (quantity >= 0),
    created_by  VARCHAR(150),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_serial_batches_model_id ON serial_batches(model_id);

CREATE TABLE IF NOT EXISTS serials (
    id              SERIAL PRIMARY KEY,
    serial_no       VARCHAR(50) NOT NULL UNIQUE,
    model_id        INTEGER NOT NULL REFERENCES models(id),
    series          VARCHAR(2) NOT NULL CHECK (series IN ('PR', 'SG')),
    batch_id        INTEGER REFERENCES serial_batches(id),
    mfg_date        DATE NOT NULL,
    status          VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'registered', 'cancelled')),
    cancel_reason   TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_serials_model_id ON serials(model_id);
CREATE INDEX IF NOT EXISTS idx_serials_batch_id ON serials(batch_id);
CREATE INDEX IF NOT EXISTS idx_serials_status ON serials(status);

CREATE TABLE IF NOT EXISTS serial_sequences (
    model_id    INTEGER NOT NULL REFERENCES models(id),
    series      VARCHAR(2) NOT NULL CHECK (series IN ('PR', 'SG')),
    last_seq    INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    PRIMARY KEY (model_id, series)
);

-- ----------------------------------------------------------------------------
-- Warranties
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS warranties (
    id                          SERIAL PRIMARY KEY,
    serial_id                   INTEGER NOT NULL UNIQUE REFERENCES serials(id),
    customer_id                 INTEGER NOT NULL REFERENCES customers(id),
    dealer_id                   INTEGER REFERENCES dealers(id),
    purchase_date               DATE NOT NULL,
    invoice_no                  VARCHAR(50),
    expiry_date                 DATE NOT NULL,
    motor_expiry_date           DATE,
    electrical_expiry_date      DATE,
    photo_product_url           TEXT,
    photo_serial_url            TEXT,
    photo_card_url              TEXT,
    status                      VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'transferred')),
    transferred_from_customer_id INTEGER REFERENCES customers(id),
    transfer_reason             TEXT,
    transfer_date               DATE,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_warranties_customer_id ON warranties(customer_id);
CREATE INDEX IF NOT EXISTS idx_warranties_dealer_id ON warranties(dealer_id);
CREATE INDEX IF NOT EXISTS idx_warranties_status ON warranties(status);
CREATE INDEX IF NOT EXISTS idx_warranties_expiry_date ON warranties(expiry_date);

-- ----------------------------------------------------------------------------
-- Problems (owner-managed problem list, per product)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS problems (
    id          SERIAL PRIMARY KEY,
    product_id  INTEGER NOT NULL REFERENCES products(id),
    label       VARCHAR(200) NOT NULL,
    active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_problems_product_id ON problems(product_id);

-- ----------------------------------------------------------------------------
-- Complaints (+ events, service reports, part usage)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS complaints (
    id                      SERIAL PRIMARY KEY,
    complaint_no            VARCHAR(30) NOT NULL UNIQUE,
    serial_id               INTEGER NOT NULL REFERENCES serials(id),
    warranty_id             INTEGER REFERENCES warranties(id),
    customer_id             INTEGER NOT NULL REFERENCES customers(id),
    centre_id               INTEGER REFERENCES centres(id),
    technician_id           INTEGER REFERENCES staff_users(id),
    problem_id              INTEGER REFERENCES problems(id),
    problem_text            TEXT NOT NULL,
    status                  VARCHAR(30) NOT NULL DEFAULT 'registered'
                            CHECK (status IN ('registered', 'centre_assigned', 'technician_assigned', 'in_progress', 'service_completed', 'closed', 'reopened', 'cancelled')),
    sla_deadline            TIMESTAMPTZ NOT NULL,
    sla_hours               INTEGER NOT NULL CHECK (sla_hours IN (72, 96)),
    distance_band           VARCHAR(10) CHECK (distance_band IS NULL OR distance_band IN ('local', 'outside', 'far')),
    house                   VARCHAR(200),
    area                    VARCHAR(200),
    city                    VARCHAR(100) NOT NULL,
    district                VARCHAR(100) NOT NULL,
    state                   VARCHAR(100) NOT NULL DEFAULT 'Maharashtra',
    pin_code                VARCHAR(10) NOT NULL,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_at               TIMESTAMPTZ,
    delay_reason            TEXT,
    cancel_reason           TEXT,
    reopen_reason           TEXT,
    happy_code_hash         TEXT,
    happy_code_attempts     INTEGER NOT NULL DEFAULT 0 CHECK (happy_code_attempts >= 0),
    happy_code_blocked_until TIMESTAMPTZ,
    alternate_mobile        VARCHAR(15),
    created_via             VARCHAR(20) NOT NULL DEFAULT 'website' CHECK (created_via IN ('website', 'phone', 'whatsapp'))
);
CREATE INDEX IF NOT EXISTS idx_complaints_complaint_no ON complaints(complaint_no);
CREATE INDEX IF NOT EXISTS idx_complaints_serial_id ON complaints(serial_id);
CREATE INDEX IF NOT EXISTS idx_complaints_warranty_id ON complaints(warranty_id);
CREATE INDEX IF NOT EXISTS idx_complaints_customer_id ON complaints(customer_id);
CREATE INDEX IF NOT EXISTS idx_complaints_centre_id ON complaints(centre_id);
CREATE INDEX IF NOT EXISTS idx_complaints_technician_id ON complaints(technician_id);
CREATE INDEX IF NOT EXISTS idx_complaints_problem_id ON complaints(problem_id);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status);
CREATE INDEX IF NOT EXISTS idx_complaints_pin_code ON complaints(pin_code);
CREATE INDEX IF NOT EXISTS idx_complaints_created_at ON complaints(created_at);
CREATE INDEX IF NOT EXISTS idx_complaints_sla_deadline ON complaints(sla_deadline);
-- Business rule 4: one OPEN complaint per serial (closed/cancelled do not count).
CREATE UNIQUE INDEX IF NOT EXISTS idx_complaints_one_open_per_serial
    ON complaints(serial_id) WHERE status NOT IN ('closed', 'cancelled');

CREATE TABLE IF NOT EXISTS complaint_events (
    id              SERIAL PRIMARY KEY,
    complaint_id    INTEGER NOT NULL REFERENCES complaints(id),
    step            VARCHAR(100) NOT NULL,
    note            TEXT,
    actor_name      VARCHAR(150),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_complaint_events_complaint_id ON complaint_events(complaint_id);

CREATE TABLE IF NOT EXISTS service_reports (
    id                  SERIAL PRIMARY KEY,
    complaint_id        INTEGER NOT NULL UNIQUE REFERENCES complaints(id),
    problem_found       TEXT NOT NULL,
    work_done           TEXT NOT NULL,
    remarks             TEXT,
    completion_datetime TIMESTAMPTZ NOT NULL,
    entered_by          VARCHAR(150) NOT NULL,
    entered_by_role     VARCHAR(20) NOT NULL CHECK (entered_by_role IN ('owner', 'centre_admin', 'technician', 'customer_care', 'customer')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_service_reports_complaint_id ON service_reports(complaint_id);

CREATE TABLE IF NOT EXISTS part_usages (
    id              SERIAL PRIMARY KEY,
    complaint_id    INTEGER NOT NULL REFERENCES complaints(id),
    part_id         INTEGER NOT NULL REFERENCES parts(id),
    qty             INTEGER NOT NULL CHECK (qty > 0),
    used_by         VARCHAR(150) NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_part_usages_complaint_id ON part_usages(complaint_id);
CREATE INDEX IF NOT EXISTS idx_part_usages_part_id ON part_usages(part_id);

-- ----------------------------------------------------------------------------
-- Stock requests, challans, discrepancy reports
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_requests (
    id          SERIAL PRIMARY KEY,
    centre_id   INTEGER NOT NULL REFERENCES centres(id),
    part_id     INTEGER NOT NULL REFERENCES parts(id),
    qty         INTEGER NOT NULL CHECK (qty > 0),
    status      VARCHAR(20) NOT NULL DEFAULT 'requested'
                CHECK (status IN ('requested', 'approved', 'dispatched', 'received', 'rejected', 'discrepancy')),
    created_by  VARCHAR(150) NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_stock_requests_centre_id ON stock_requests(centre_id);
CREATE INDEX IF NOT EXISTS idx_stock_requests_part_id ON stock_requests(part_id);
CREATE INDEX IF NOT EXISTS idx_stock_requests_status ON stock_requests(status);

CREATE TABLE IF NOT EXISTS challans (
    id                  SERIAL PRIMARY KEY,
    challan_no          VARCHAR(30) NOT NULL UNIQUE,
    type                VARCHAR(20) NOT NULL CHECK (type IN ('transfer', 'return')),
    centre_id           INTEGER NOT NULL REFERENCES centres(id),
    part_id             INTEGER NOT NULL REFERENCES parts(id),
    qty_good            INTEGER NOT NULL DEFAULT 0 CHECK (qty_good >= 0),
    qty_defective       INTEGER NOT NULL DEFAULT 0 CHECK (qty_defective >= 0),
    status              VARCHAR(20) NOT NULL DEFAULT 'created'
                        CHECK (status IN ('created', 'dispatched', 'received', 'confirmed', 'cancelled', 'revised')),
    related_request_id  INTEGER REFERENCES stock_requests(id),
    created_by          VARCHAR(150) NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_challans_centre_id ON challans(centre_id);
CREATE INDEX IF NOT EXISTS idx_challans_part_id ON challans(part_id);
CREATE INDEX IF NOT EXISTS idx_challans_status ON challans(status);
CREATE INDEX IF NOT EXISTS idx_challans_related_request_id ON challans(related_request_id);

CREATE TABLE IF NOT EXISTS discrepancy_reports (
    id              SERIAL PRIMARY KEY,
    challan_id      INTEGER NOT NULL REFERENCES challans(id),
    expected_qty    INTEGER NOT NULL CHECK (expected_qty >= 0),
    received_qty    INTEGER NOT NULL CHECK (received_qty >= 0),
    note            TEXT,
    status          VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_discrepancy_reports_challan_id ON discrepancy_reports(challan_id);
CREATE INDEX IF NOT EXISTS idx_discrepancy_reports_status ON discrepancy_reports(status);

-- ----------------------------------------------------------------------------
-- Replacements, payments, feedback
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS replacements (
    id              SERIAL PRIMARY KEY,
    complaint_id    INTEGER NOT NULL REFERENCES complaints(id),
    old_serial_id   INTEGER NOT NULL REFERENCES serials(id),
    new_serial_id   INTEGER REFERENCES serials(id),
    reason          TEXT NOT NULL,
    photos          TEXT,
    inspection      TEXT,
    status          VARCHAR(20) NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected', 'issued')),
    decided_by      VARCHAR(150),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_replacements_complaint_id ON replacements(complaint_id);
CREATE INDEX IF NOT EXISTS idx_replacements_old_serial_id ON replacements(old_serial_id);
CREATE INDEX IF NOT EXISTS idx_replacements_new_serial_id ON replacements(new_serial_id);
CREATE INDEX IF NOT EXISTS idx_replacements_status ON replacements(status);

CREATE TABLE IF NOT EXISTS payments (
    id              SERIAL PRIMARY KEY,
    complaint_id    INTEGER NOT NULL UNIQUE REFERENCES complaints(id),
    centre_id       INTEGER NOT NULL REFERENCES centres(id),
    amount          INTEGER NOT NULL CHECK (amount >= 0),
    status          VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'paid')),
    mode            VARCHAR(20) CHECK (mode IS NULL OR mode IN ('UPI', 'Bank Transfer', 'Cash')),
    reference_id    TEXT,
    approved_by     VARCHAR(150),
    paid_by         VARCHAR(150),
    notes           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payments_centre_id ON payments(centre_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);

CREATE TABLE IF NOT EXISTS feedback (
    id              SERIAL PRIMARY KEY,
    complaint_id    INTEGER NOT NULL REFERENCES complaints(id),
    centre_id       INTEGER NOT NULL REFERENCES centres(id),
    stars           INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
    comment         TEXT,
    source          VARCHAR(20) NOT NULL DEFAULT 'portal' CHECK (source IN ('portal', 'whatsapp')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_feedback_complaint_id ON feedback(complaint_id);
CREATE INDEX IF NOT EXISTS idx_feedback_centre_id ON feedback(centre_id);

-- ----------------------------------------------------------------------------
-- Notifications, alerts, activity log, settings, sequences
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
    id                  SERIAL PRIMARY KEY,
    channel             VARCHAR(20) NOT NULL CHECK (channel IN ('sms', 'whatsapp')),
    recipient_mobile    VARCHAR(15) NOT NULL,
    event               VARCHAR(100) NOT NULL,
    message             TEXT NOT NULL,
    status              VARCHAR(20) NOT NULL DEFAULT 'demo_not_connected'
                        CHECK (status IN ('demo_not_connected', 'delivered', 'failed')),
    complaint_id        INTEGER REFERENCES complaints(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_complaint_id ON notifications(complaint_id);
CREATE INDEX IF NOT EXISTS idx_notifications_status ON notifications(status);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_mobile ON notifications(recipient_mobile);

CREATE TABLE IF NOT EXISTS alerts (
    id              SERIAL PRIMARY KEY,
    type            VARCHAR(30) NOT NULL CHECK (type IN ('sla_overrun', 'happy_code_failure', 'stock_discrepancy', 'pending_requests', 'replacement_pending', 'failed_notification', 'unassigned')),
    title           TEXT NOT NULL,
    related_type    VARCHAR(50),
    related_id      INTEGER,
    is_read         BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_alerts_type ON alerts(type);
CREATE INDEX IF NOT EXISTS idx_alerts_is_read ON alerts(is_read);
CREATE INDEX IF NOT EXISTS idx_alerts_created_at ON alerts(created_at);

CREATE TABLE IF NOT EXISTS activity_log (
    id              SERIAL PRIMARY KEY,
    actor_name      VARCHAR(150) NOT NULL,
    actor_role      VARCHAR(20) NOT NULL CHECK (actor_role IN ('owner', 'centre_admin', 'technician', 'customer_care', 'customer', 'system')),
    action          TEXT NOT NULL,
    related_type    VARCHAR(50),
    related_id      INTEGER,
    old_value       TEXT,
    new_value       TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_activity_log_actor_name ON activity_log(actor_name);
CREATE INDEX IF NOT EXISTS idx_activity_log_related_type ON activity_log(related_type);
CREATE INDEX IF NOT EXISTS idx_activity_log_created_at ON activity_log(created_at);

-- Append-only: activity_log may never be updated or deleted.
CREATE OR REPLACE FUNCTION prevent_activity_log_change()
RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'activity_log is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_activity_log_no_update ON activity_log;
CREATE TRIGGER trg_activity_log_no_update
    BEFORE UPDATE OR DELETE ON activity_log
    FOR EACH ROW EXECUTE FUNCTION prevent_activity_log_change();

CREATE TABLE IF NOT EXISTS settings (
    key         VARCHAR(100) PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_by  VARCHAR(150),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS complaint_sequences (
    id          INTEGER PRIMARY KEY,
    last_seq    INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0)
);

CREATE TABLE IF NOT EXISTS challan_sequences (
    id          INTEGER PRIMARY KEY,
    last_seq    INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0)
);
