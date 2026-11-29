-- ============================================================================
-- LUMOVIR Warranty & Service Management CRM — seed.sql
-- Run AFTER schema.sql in the Supabase SQL editor. Pure SQL only.
-- All rows are DEMO / sample data (fictional mobiles 98765000xx, demo emails
-- ending .demo). Any sample payment row is labelled "Demo sample" in notes.
-- NEVER include a realistic payment reference (no UPI/2026/xxxxx strings).
--
-- Staff passwords: bcrypt hash of the DEMO password `Demo@1234`, generated
-- with this exact command (passlib):
--   python3 -c "from passlib.context import CryptContext; print(CryptContext(schemes=['bcrypt']).hash('Demo@1234'))"
-- The hash below is the output of that command. NEVER put a plaintext
-- password in this file. Change all demo passwords before production.
-- Owner TOTP provisioning secret (demo only): JBSWY3DPEHPK3PXP
--   otpauth://totp/LUMOVIR:owner@lumovir.demo?secret=JBSWY3DPEHPK3PXP&issuer=LUMOVIR
-- Happy Code hashes below are bcrypt hashes of the demo codes 482916 and
-- 123456, generated with the same passlib command above.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- Products (8) — warranty defaults from the contract
-- ----------------------------------------------------------------------------
INSERT INTO products (code, name, default_warranty_months, motor_warranty_months, electrical_warranty_months) VALUES
    ('CF', 'Ceiling Fan', 24, NULL, NULL),
    ('TF', 'Table Fan', 24, NULL, NULL),
    ('PF', 'Pedestal Fan', 24, NULL, NULL),
    ('WF', 'Wall Fan', 24, NULL, NULL),
    ('IR', 'Immersion Rod', 24, NULL, NULL),
    ('EI', 'Electric Iron', 24, NULL, NULL),
    ('MX', 'Mixer', 24, 60, 24),
    ('IC', 'Induction', 12, NULL, NULL)
ON CONFLICT (code) DO NOTHING;

-- ----------------------------------------------------------------------------
-- Models — 5 per category (40 models), short unique codes
-- ----------------------------------------------------------------------------
INSERT INTO models (product_id, code, name, series, size, colour, warranty_months, motor_warranty_months, electrical_warranty_months) VALUES
    ((SELECT id FROM products WHERE code='CF'), 'BCF', 'Breeze Pro Ceiling Fan', 'PR', '1200mm', 'Ivory White', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='CF'), 'ACF', 'Aura Luxe Ceiling Fan', 'SG', '1200mm', 'Matte Brown', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='CF'), 'DCF', 'Deco Plus Ceiling Fan', 'PR', '900mm', 'White', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='CF'), 'ECF', 'Eco Breeze Ceiling Fan', 'PR', '1400mm', 'Silver Grey', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='CF'), 'SCF', 'Swift Air Ceiling Fan', 'PR', '1200mm', 'Beige', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='TF'), 'TCA', 'CoolAir Table Fan', 'PR', '400mm', 'White', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='TF'), 'TTA', 'TurboAir Table Fan', 'PR', '400mm', 'Blue', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='TF'), 'TDA', 'DeskAir Table Fan', 'PR', '300mm', 'White', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='TF'), 'TSA', 'StormAir Table Fan', 'SG', '450mm', 'Black', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='TF'), 'TWA', 'WindAir Table Fan', 'PR', '400mm', 'Grey', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='PF'), 'PST', 'Storm Pedestal Fan', 'PR', '500mm', 'White', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='PF'), 'PPR', 'Pedestal Pro Fan', 'PR', '450mm', 'Blue', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='PF'), 'PTO', 'Tornado Pedestal Fan', 'SG', '500mm', 'Black', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='PF'), 'PWI', 'WindPro Pedestal Fan', 'PR', '400mm', 'White', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='PF'), 'PFL', 'FloAir Pedestal Fan', 'PR', '450mm', 'Grey', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='WF'), 'WBR', 'BreezeWall Wall Fan', 'PR', '400mm', 'White', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='WF'), 'WWA', 'WallAir Wall Fan', 'PR', '400mm', 'Blue', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='WF'), 'WST', 'StormWall Wall Fan', 'SG', '450mm', 'Black', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='WF'), 'WCO', 'CoolWall Wall Fan', 'PR', '300mm', 'White', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='WF'), 'WSL', 'SlimWall Wall Fan', 'PR', '400mm', 'Grey', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='IR'), 'IRH', 'QuickHeat Immersion Rod', 'PR', '1500W', 'Steel', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='IR'), 'IRA', 'AquaHeat Immersion Rod', 'PR', '1000W', 'Steel', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='IR'), 'IRS', 'SpeedHeat Immersion Rod', 'PR', '2000W', 'Steel', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='IR'), 'IRF', 'FastHeat Immersion Rod', 'SG', '1500W', 'Steel', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='IR'), 'IRP', 'PowerHeat Immersion Rod', 'PR', '1000W', 'Steel', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='EI'), 'ESP', 'SmoothPress Electric Iron', 'PR', '1000W', 'White', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='EI'), 'EDR', 'DryIron Electric Iron', 'PR', '750W', 'Blue', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='EI'), 'EST', 'SteamPress Electric Iron', 'SG', '1200W', 'White', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='EI'), 'EHE', 'HeavyPress Electric Iron', 'PR', '1000W', 'Grey', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='EI'), 'ELI', 'LightIron Electric Iron', 'PR', '750W', 'Pink', 24, NULL, NULL),
    ((SELECT id FROM products WHERE code='MX'), 'MCP', 'ChefPro 750 Mixer Grinder', 'PR', '750W', 'White', 24, 60, 24),
    ((SELECT id FROM products WHERE code='MX'), 'MJP', 'JuicerPro Mixer Grinder', 'PR', '500W', 'Blue', 24, 60, 24),
    ((SELECT id FROM products WHERE code='MX'), 'MGR', 'GrindMaster Mixer Grinder', 'SG', '750W', 'Black', 24, 60, 24),
    ((SELECT id FROM products WHERE code='MX'), 'MBL', 'BlendPro Mixer Grinder', 'PR', '600W', 'White', 24, 60, 24),
    ((SELECT id FROM products WHERE code='MX'), 'MMX', 'MixMaster Mixer Grinder', 'PR', '550W', 'Grey', 24, 60, 24),
    ((SELECT id FROM products WHERE code='IC'), 'ICO', 'InstaCook Induction Cooktop', 'PR', '2000W', 'Black', 12, NULL, NULL),
    ((SELECT id FROM products WHERE code='IC'), 'IHE', 'HeatWave Infrared Cooktop', 'PR', '1800W', 'Black', 12, NULL, NULL),
    ((SELECT id FROM products WHERE code='IC'), 'ISL', 'SlimCook Induction Cooktop', 'PR', '1600W', 'Black', 12, NULL, NULL),
    ((SELECT id FROM products WHERE code='IC'), 'ITU', 'TurboCook Induction Cooktop', 'SG', '2000W', 'Silver', 12, NULL, NULL),
    ((SELECT id FROM products WHERE code='IC'), 'IPR', 'ProCook Induction Cooktop', 'PR', '1800W', 'Black', 12, NULL, NULL)
ON CONFLICT (code) DO NOTHING;

-- ----------------------------------------------------------------------------
-- Centres (4)
-- ----------------------------------------------------------------------------
INSERT INTO centres (name, city, district, state, pin_code, address, mobile, email) VALUES
    ('Ahilyanagar Service Centre', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414001', 'Shop 4, MG Road, Ahilyanagar, Maharashtra 414001', '9876500091', 'centre.ahilyanagar@lumovir.demo'),
    ('Pune Service Centre', 'Pune', 'Pune', 'Maharashtra', '411001', 'Office 12, FC Road, Pune, Maharashtra 411001', '9876500092', 'centre.pune@lumovir.demo'),
    ('Mumbai Service Centre', 'Mumbai', 'Mumbai', 'Maharashtra', '400001', 'Unit 7, Fort, Mumbai, Maharashtra 400001', '9876500093', 'centre.mumbai@lumovir.demo'),
    ('Nashik Service Centre', 'Nashik', 'Nashik', 'Maharashtra', '422001', 'Shop 9, College Road, Nashik, Maharashtra 422001', '9876500094', 'centre.nashik@lumovir.demo')
ON CONFLICT DO NOTHING;

-- PIN mappings. PIN 413001 is DELIBERATELY left unmapped (Unassigned demo).
INSERT INTO pin_mappings (pin_code, centre_id, distance_band) VALUES
    ('414001', (SELECT id FROM centres WHERE city='Ahilyanagar'), 'local'),
    ('414002', (SELECT id FROM centres WHERE city='Ahilyanagar'), 'local'),
    ('414003', (SELECT id FROM centres WHERE city='Ahilyanagar'), 'far'),
    ('411001', (SELECT id FROM centres WHERE city='Pune'), 'local'),
    ('411002', (SELECT id FROM centres WHERE city='Pune'), 'outside'),
    ('411003', (SELECT id FROM centres WHERE city='Pune'), 'far'),
    ('400001', (SELECT id FROM centres WHERE city='Mumbai'), 'local'),
    ('400002', (SELECT id FROM centres WHERE city='Mumbai'), 'outside'),
    ('400003', (SELECT id FROM centres WHERE city='Mumbai'), 'far'),
    ('422001', (SELECT id FROM centres WHERE city='Nashik'), 'local'),
    ('422002', (SELECT id FROM centres WHERE city='Nashik'), 'outside'),
    ('422003', (SELECT id FROM centres WHERE city='Nashik'), 'far')
ON CONFLICT (pin_code) DO NOTHING;

-- ----------------------------------------------------------------------------
-- Dealers (6)
-- ----------------------------------------------------------------------------
INSERT INTO dealers (name, mobile, shop_name, district, city, pin_code, address) VALUES
    ('Patil Electronics', '9876500101', 'Patil Electronics', 'Ahilyanagar', 'Ahilyanagar', '414001', 'Main Road, Ahilyanagar, Maharashtra 414001'),
    ('Sharma Traders', '9876500102', 'Sharma Traders', 'Pune', 'Pune', '411001', 'Laxmi Road, Pune, Maharashtra 411001'),
    ('City Electricals', '9876500103', 'City Electricals', 'Mumbai', 'Mumbai', '400001', 'Lamington Road, Mumbai, Maharashtra 400001'),
    ('Nashik Home Appliances', '9876500104', 'Nashik Home Appliances', 'Nashik', 'Nashik', '422001', 'College Road, Nashik, Maharashtra 422001'),
    ('Shree Ganesh Electricals', '9876500105', 'Shree Ganesh Electricals', 'Ahilyanagar', 'Ahilyanagar', '414002', 'Station Road, Ahilyanagar, Maharashtra 414002'),
    ('Om Sai Traders', '9876500106', 'Om Sai Traders', 'Pune', 'Pune', '411002', 'Karve Road, Pune, Maharashtra 411002')
ON CONFLICT (name, city) DO NOTHING;

-- ----------------------------------------------------------------------------
-- Staff — the 5 demo accounts. Password hash = bcrypt('Demo@1234').
-- Demo password hash (see header for the generating command):
--   $2b$12$dTXL6P5FP43bNZYyh7hDJ.FC1PQR1E6eCWOhfS4aZ3t4tVBmIfUd2
-- ----------------------------------------------------------------------------
INSERT INTO staff_users (name, email, mobile, password_hash, role, centre_id, totp_secret) VALUES
    ('Owner', 'owner@lumovir.demo', '9876500001', '$2b$12$dTXL6P5FP43bNZYyh7hDJ.FC1PQR1E6eCWOhfS4aZ3t4tVBmIfUd2', 'owner', NULL, 'JBSWY3DPEHPK3PXP'),
    ('Ahilyanagar Centre Admin', 'centre.ahilyanagar@lumovir.demo', '9876500002', '$2b$12$dTXL6P5FP43bNZYyh7hDJ.FC1PQR1E6eCWOhfS4aZ3t4tVBmIfUd2', 'centre_admin', (SELECT id FROM centres WHERE city='Ahilyanagar'), NULL),
    ('Pune Centre Admin', 'centre.pune@lumovir.demo', '9876500003', '$2b$12$dTXL6P5FP43bNZYyh7hDJ.FC1PQR1E6eCWOhfS4aZ3t4tVBmIfUd2', 'centre_admin', (SELECT id FROM centres WHERE city='Pune'), NULL),
    ('Suresh Jadhav', 'tech.suresh@lumovir.demo', '9876500004', '$2b$12$dTXL6P5FP43bNZYyh7hDJ.FC1PQR1E6eCWOhfS4aZ3t4tVBmIfUd2', 'technician', (SELECT id FROM centres WHERE city='Ahilyanagar'), NULL),
    ('Customer Care', 'care@lumovir.demo', '9876500005', '$2b$12$dTXL6P5FP43bNZYyh7hDJ.FC1PQR1E6eCWOhfS4aZ3t4tVBmIfUd2', 'customer_care', NULL, NULL)
ON CONFLICT (email) DO NOTHING;

-- One demo staff OTP row (bcrypt hash of demo code 123456, valid 10 min).
INSERT INTO staff_otps (staff_id, otp_hash, expires_at, used)
VALUES ((SELECT id FROM staff_users WHERE email='owner@lumovir.demo'),
        '$2b$12$tvJedCsrw8cOKFXqPlX53OoAury4.8zisSqHYb6okeAW0XxkZu/Iu',
        now() + interval '10 minutes', FALSE);

-- ----------------------------------------------------------------------------
-- Parts (10)
-- ----------------------------------------------------------------------------
INSERT INTO parts (code, name, category, unit) VALUES
    ('CAP-25', 'Capacitor 2.5uF', 'Capacitor', 'pcs'),
    ('CAP-315', 'Capacitor 3.15uF', 'Capacitor', 'pcs'),
    ('MOT-WND', 'Motor Winding Set', 'Motor', 'pcs'),
    ('BLD-SET', 'Fan Blade Set', 'Blade', 'pcs'),
    ('REM-01', 'Remote Control', 'Remote', 'pcs'),
    ('JAR-SET', 'Mixer Jar Set', 'Mixer', 'pcs'),
    ('BLD-MX', 'Mixer Blade', 'Mixer', 'pcs'),
    ('HEAT-EL', 'Heating Element', 'Heating', 'pcs'),
    ('THERM-01', 'Thermostat', 'Heating', 'pcs'),
    ('CORD-01', 'Power Cord', 'Electrical', 'pcs')
ON CONFLICT (code) DO NOTHING;

-- Warehouse stock + purchases
INSERT INTO warehouse_stock (part_id, good_qty, defective_qty) VALUES
    ((SELECT id FROM parts WHERE code='CAP-25'), 120, 8),
    ((SELECT id FROM parts WHERE code='CAP-315'), 90, 5),
    ((SELECT id FROM parts WHERE code='MOT-WND'), 25, 2),
    ((SELECT id FROM parts WHERE code='BLD-SET'), 60, 4),
    ((SELECT id FROM parts WHERE code='REM-01'), 40, 1),
    ((SELECT id FROM parts WHERE code='JAR-SET'), 30, 2),
    ((SELECT id FROM parts WHERE code='BLD-MX'), 45, 3),
    ((SELECT id FROM parts WHERE code='HEAT-EL'), 35, 2),
    ((SELECT id FROM parts WHERE code='THERM-01'), 50, 2),
    ((SELECT id FROM parts WHERE code='CORD-01'), 80, 3)
ON CONFLICT (part_id) DO NOTHING;

INSERT INTO warehouse_purchases (part_id, qty_good, qty_defective, entered_by) VALUES
    ((SELECT id FROM parts WHERE code='CAP-25'), 100, 10, 'Owner'),
    ((SELECT id FROM parts WHERE code='CAP-315'), 80, 5, 'Owner'),
    ((SELECT id FROM parts WHERE code='MOT-WND'), 20, 2, 'Owner'),
    ((SELECT id FROM parts WHERE code='BLD-SET'), 50, 4, 'Owner');

-- Per-centre stock (Good / Defective)
INSERT INTO centre_stock (centre_id, part_id, good_qty, defective_qty) VALUES
    ((SELECT id FROM centres WHERE city='Ahilyanagar'), (SELECT id FROM parts WHERE code='CAP-25'), 18, 1),
    ((SELECT id FROM centres WHERE city='Ahilyanagar'), (SELECT id FROM parts WHERE code='CAP-315'), 12, 0),
    ((SELECT id FROM centres WHERE city='Ahilyanagar'), (SELECT id FROM parts WHERE code='BLD-SET'), 8, 1),
    ((SELECT id FROM centres WHERE city='Ahilyanagar'), (SELECT id FROM parts WHERE code='REM-01'), 6, 0),
    ((SELECT id FROM centres WHERE city='Ahilyanagar'), (SELECT id FROM parts WHERE code='MOT-WND'), 3, 0),
    ((SELECT id FROM centres WHERE city='Pune'), (SELECT id FROM parts WHERE code='CAP-25'), 15, 1),
    ((SELECT id FROM centres WHERE city='Pune'), (SELECT id FROM parts WHERE code='CAP-315'), 10, 0),
    ((SELECT id FROM centres WHERE city='Pune'), (SELECT id FROM parts WHERE code='BLD-SET'), 5, 0),
    ((SELECT id FROM centres WHERE city='Pune'), (SELECT id FROM parts WHERE code='HEAT-EL'), 4, 0),
    ((SELECT id FROM centres WHERE city='Mumbai'), (SELECT id FROM parts WHERE code='CAP-25'), 20, 2),
    ((SELECT id FROM centres WHERE city='Mumbai'), (SELECT id FROM parts WHERE code='CAP-315'), 14, 1),
    ((SELECT id FROM centres WHERE city='Mumbai'), (SELECT id FROM parts WHERE code='BLD-SET'), 7, 0),
    ((SELECT id FROM centres WHERE city='Mumbai'), (SELECT id FROM parts WHERE code='REM-01'), 5, 0),
    ((SELECT id FROM centres WHERE city='Nashik'), (SELECT id FROM parts WHERE code='CAP-25'), 12, 0),
    ((SELECT id FROM centres WHERE city='Nashik'), (SELECT id FROM parts WHERE code='CAP-315'), 9, 1),
    ((SELECT id FROM centres WHERE city='Nashik'), (SELECT id FROM parts WHERE code='BLD-SET'), 6, 0),
    ((SELECT id FROM centres WHERE city='Nashik'), (SELECT id FROM parts WHERE code='THERM-01'), 5, 0)
ON CONFLICT (centre_id, part_id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- Serial batches
-- ----------------------------------------------------------------------------
INSERT INTO serial_batches (batch_no, model_id, series, mfg_date, quantity, created_by) VALUES
    ('B-1042', (SELECT id FROM models WHERE code='BCF'), 'PR', '2026-11-16', 500, 'Owner'),
    ('B-1043', (SELECT id FROM models WHERE code='ACF'), 'SG', '2026-11-16', 200, 'Owner'),
    ('B-1044', (SELECT id FROM models WHERE code='TCA'), 'PR', '2026-11-17', 300, 'Owner'),
    ('B-1045', (SELECT id FROM models WHERE code='PST'), 'PR', '2026-11-17', 250, 'Owner'),
    ('B-1046', (SELECT id FROM models WHERE code='WBR'), 'PR', '2026-11-17', 200, 'Owner'),
    ('B-1047', (SELECT id FROM models WHERE code='IRH'), 'PR', '2026-11-18', 400, 'Owner'),
    ('B-1048', (SELECT id FROM models WHERE code='ESP'), 'PR', '2026-11-18', 300, 'Owner'),
    ('B-1049', (SELECT id FROM models WHERE code='MCP'), 'PR', '2026-11-18', 250, 'Owner'),
    ('B-1050', (SELECT id FROM models WHERE code='ICO'), 'PR', '2026-11-19', 300, 'Owner'),
    ('B-1051', (SELECT id FROM models WHERE code='BCF'), 'PR', '2026-11-20', 1, 'Owner')
ON CONFLICT (batch_no) DO NOTHING;

-- ----------------------------------------------------------------------------
-- Serials (23). Worked example serial is LUM-PR-BCF-261116-0001.
-- ----------------------------------------------------------------------------
INSERT INTO serials (serial_no, model_id, series, batch_id, mfg_date, status) VALUES
    ('LUM-PR-BCF-261116-0001', (SELECT id FROM models WHERE code='BCF'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1042'), '2026-11-16', 'registered'),
    ('LUM-PR-BCF-261116-0002', (SELECT id FROM models WHERE code='BCF'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1042'), '2026-11-16', 'registered'),
    ('LUM-PR-BCF-261116-0003', (SELECT id FROM models WHERE code='BCF'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1042'), '2026-11-16', 'registered'),
    ('LUM-PR-BCF-261116-0004', (SELECT id FROM models WHERE code='BCF'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1042'), '2026-11-16', 'registered'),
    ('LUM-PR-BCF-261116-0005', (SELECT id FROM models WHERE code='BCF'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1042'), '2026-11-16', 'active'),
    ('LUM-PR-BCF-261120-0006', (SELECT id FROM models WHERE code='BCF'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1051'), '2026-11-20', 'registered'),
    ('LUM-SG-ACF-261116-0001', (SELECT id FROM models WHERE code='ACF'), 'SG', (SELECT id FROM serial_batches WHERE batch_no='B-1043'), '2026-11-16', 'registered'),
    ('LUM-SG-ACF-261116-0002', (SELECT id FROM models WHERE code='ACF'), 'SG', (SELECT id FROM serial_batches WHERE batch_no='B-1043'), '2026-11-16', 'registered'),
    ('LUM-PR-TCA-261117-0001', (SELECT id FROM models WHERE code='TCA'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1044'), '2026-11-17', 'registered'),
    ('LUM-PR-TCA-261117-0002', (SELECT id FROM models WHERE code='TCA'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1044'), '2026-11-17', 'registered'),
    ('LUM-PR-PST-261117-0001', (SELECT id FROM models WHERE code='PST'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1045'), '2026-11-17', 'registered'),
    ('LUM-PR-PST-261117-0002', (SELECT id FROM models WHERE code='PST'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1045'), '2026-11-17', 'active'),
    ('LUM-PR-WBR-261117-0001', (SELECT id FROM models WHERE code='WBR'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1046'), '2026-11-17', 'registered'),
    ('LUM-PR-WBR-261117-0002', (SELECT id FROM models WHERE code='WBR'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1046'), '2026-11-17', 'active'),
    ('LUM-PR-IRH-261118-0001', (SELECT id FROM models WHERE code='IRH'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1047'), '2026-11-18', 'registered'),
    ('LUM-PR-IRH-261118-0002', (SELECT id FROM models WHERE code='IRH'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1047'), '2026-11-18', 'active'),
    ('LUM-PR-ESP-261118-0001', (SELECT id FROM models WHERE code='ESP'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1048'), '2026-11-18', 'registered'),
    ('LUM-PR-ESP-261118-0002', (SELECT id FROM models WHERE code='ESP'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1048'), '2026-11-18', 'active'),
    ('LUM-PR-MCP-261118-0001', (SELECT id FROM models WHERE code='MCP'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1049'), '2026-11-18', 'registered'),
    ('LUM-PR-MCP-261118-0002', (SELECT id FROM models WHERE code='MCP'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1049'), '2026-11-18', 'active'),
    ('LUM-PR-MCP-261118-0003', (SELECT id FROM models WHERE code='MCP'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1049'), '2026-11-18', 'registered'),
    ('LUM-PR-ICO-261119-0001', (SELECT id FROM models WHERE code='ICO'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1050'), '2026-11-19', 'registered'),
    ('LUM-PR-ICO-261119-0002', (SELECT id FROM models WHERE code='ICO'), 'PR', (SELECT id FROM serial_batches WHERE batch_no='B-1050'), '2026-11-19', 'active')
ON CONFLICT (serial_no) DO NOTHING;

INSERT INTO serial_sequences (model_id, series, last_seq) VALUES
    ((SELECT id FROM models WHERE code='BCF'), 'PR', 6),
    ((SELECT id FROM models WHERE code='ACF'), 'SG', 2),
    ((SELECT id FROM models WHERE code='TCA'), 'PR', 2),
    ((SELECT id FROM models WHERE code='PST'), 'PR', 2),
    ((SELECT id FROM models WHERE code='WBR'), 'PR', 2),
    ((SELECT id FROM models WHERE code='IRH'), 'PR', 2),
    ((SELECT id FROM models WHERE code='ESP'), 'PR', 2),
    ((SELECT id FROM models WHERE code='MCP'), 'PR', 3),
    ((SELECT id FROM models WHERE code='ICO'), 'PR', 2)
ON CONFLICT (model_id, series) DO NOTHING;

-- ----------------------------------------------------------------------------
-- Customers (16, fictional demo mobiles)
-- ----------------------------------------------------------------------------
INSERT INTO customers (name, mobile, house, area, city, district, state, pin_code) VALUES
    ('Ramesh Patil', '9876500010', 'Flat 201, Shanti Heights', 'Savedi', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414001'),
    ('Sunita Deshmukh', '9876500011', 'House 12, Lane 3', 'Kothrud', 'Pune', 'Pune', 'Maharashtra', '411001'),
    ('Amit Verma', '9876500012', 'Flat 5, Sea View', 'Fort', 'Mumbai', 'Mumbai', 'Maharashtra', '400001'),
    ('Priya Nair', '9876500013', 'House 8, MG Road', 'College Road', 'Nashik', 'Nashik', 'Maharashtra', '422001'),
    ('Vikram Singh', '9876500014', 'Flat 301, Sunrise Apt', 'Savedi', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414002'),
    ('Anita Joshi', '9876500015', 'House 22, Green Park', 'Baner', 'Pune', 'Pune', 'Maharashtra', '411002'),
    ('Rahul Sharma', '9876500016', 'Flat 11, Palm Court', 'Andheri', 'Mumbai', 'Mumbai', 'Maharashtra', '400001'),
    ('Kavita Patil', '9876500017', 'House 4, Shivaji Nagar', 'Gangapur Road', 'Nashik', 'Nashik', 'Maharashtra', '422002'),
    ('Sanjay Gupta', '9876500018', 'Flat 102, Om Residency', 'Savedi', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414001'),
    ('Meera Kulkarni', '9876500019', 'House 30, Model Colony', 'Shivajinagar', 'Pune', 'Pune', 'Maharashtra', '411001'),
    ('Arjun Mehta', '9876500020', 'Flat 7, Lake Homes', 'Powai', 'Mumbai', 'Mumbai', 'Maharashtra', '400001'),
    ('Neha Reddy', '9876500021', 'House 9, Station Road', 'Karad', 'Karad', 'Satara', 'Maharashtra', '413001'),
    ('Deepak Pawar', '9876500022', 'Flat 401, Sai Darshan', 'Savedi', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414001'),
    ('Rohit Kale', '9876500023', 'House 15, CIDCO', 'Savedi', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414001'),
    ('Sneha Jadhav', '9876500024', 'Flat 208, Krishna Apt', 'Savedi', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414001'),
    ('Manoj Shinde', '9876500025', 'House 6, Pipeline Road', 'Savedi', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414001')
ON CONFLICT DO NOTHING;

-- ----------------------------------------------------------------------------
-- Warranties (17, across categories).
-- Worked example (exact): Ramesh Patil, purchased 20 Nov 2026,
-- expiry 19 Nov 2028 (24 months, fans).
-- ----------------------------------------------------------------------------
INSERT INTO warranties (serial_id, customer_id, dealer_id, purchase_date, invoice_no, expiry_date, motor_expiry_date, electrical_expiry_date, photo_product_url, photo_serial_url, photo_card_url, status) VALUES
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0001'), (SELECT id FROM customers WHERE mobile='9876500010'), (SELECT id FROM dealers WHERE name='Patil Electronics'), '2026-11-20', 'PE-2026-1187', '2028-11-19', NULL, NULL, 'warranty-photos/LUM-PR-BCF-261116-0001-product.jpg', 'warranty-photos/LUM-PR-BCF-261116-0001-serial.jpg', 'warranty-photos/LUM-PR-BCF-261116-0001-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0002'), (SELECT id FROM customers WHERE mobile='9876500011'), (SELECT id FROM dealers WHERE name='Sharma Traders'), '2026-11-21', 'ST-2026-0441', '2028-11-20', NULL, NULL, 'warranty-photos/LUM-PR-BCF-261116-0002-product.jpg', 'warranty-photos/LUM-PR-BCF-261116-0002-serial.jpg', 'warranty-photos/LUM-PR-BCF-261116-0002-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0003'), (SELECT id FROM customers WHERE mobile='9876500021'), (SELECT id FROM dealers WHERE name='Patil Electronics'), '2026-11-21', 'PE-2026-1190', '2028-11-20', NULL, NULL, 'warranty-photos/LUM-PR-BCF-261116-0003-product.jpg', 'warranty-photos/LUM-PR-BCF-261116-0003-serial.jpg', 'warranty-photos/LUM-PR-BCF-261116-0003-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0004'), (SELECT id FROM customers WHERE mobile='9876500022'), (SELECT id FROM dealers WHERE name='Patil Electronics'), '2026-11-21', 'PE-2026-1192', '2028-11-20', NULL, NULL, 'warranty-photos/LUM-PR-BCF-261116-0004-product.jpg', 'warranty-photos/LUM-PR-BCF-261116-0004-serial.jpg', 'warranty-photos/LUM-PR-BCF-261116-0004-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261120-0006'), (SELECT id FROM customers WHERE mobile='9876500022'), (SELECT id FROM dealers WHERE name='Patil Electronics'), '2026-11-21', 'PE-2026-1192', '2028-11-20', NULL, NULL, 'warranty-photos/LUM-PR-BCF-261120-0006-product.jpg', 'warranty-photos/LUM-PR-BCF-261120-0006-serial.jpg', 'warranty-photos/LUM-PR-BCF-261120-0006-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-SG-ACF-261116-0001'), (SELECT id FROM customers WHERE mobile='9876500012'), (SELECT id FROM dealers WHERE name='City Electricals'), '2026-11-22', 'CE-2026-0771', '2028-11-21', NULL, NULL, 'warranty-photos/LUM-SG-ACF-261116-0001-product.jpg', 'warranty-photos/LUM-SG-ACF-261116-0001-serial.jpg', 'warranty-photos/LUM-SG-ACF-261116-0001-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-SG-ACF-261116-0002'), (SELECT id FROM customers WHERE mobile='9876500023'), (SELECT id FROM dealers WHERE name='Shree Ganesh Electricals'), '2026-11-22', 'SGE-2026-0210', '2028-11-21', NULL, NULL, 'warranty-photos/LUM-SG-ACF-261116-0002-product.jpg', 'warranty-photos/LUM-SG-ACF-261116-0002-serial.jpg', 'warranty-photos/LUM-SG-ACF-261116-0002-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-TCA-261117-0001'), (SELECT id FROM customers WHERE mobile='9876500013'), (SELECT id FROM dealers WHERE name='Nashik Home Appliances'), '2026-11-22', 'NHA-2026-0330', '2028-11-21', NULL, NULL, 'warranty-photos/LUM-PR-TCA-261117-0001-product.jpg', 'warranty-photos/LUM-PR-TCA-261117-0001-serial.jpg', 'warranty-photos/LUM-PR-TCA-261117-0001-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-TCA-261117-0002'), (SELECT id FROM customers WHERE mobile='9876500024'), (SELECT id FROM dealers WHERE name='Patil Electronics'), '2026-11-23', 'PE-2026-1201', '2028-11-22', NULL, NULL, 'warranty-photos/LUM-PR-TCA-261117-0002-product.jpg', 'warranty-photos/LUM-PR-TCA-261117-0002-serial.jpg', 'warranty-photos/LUM-PR-TCA-261117-0002-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-PST-261117-0001'), (SELECT id FROM customers WHERE mobile='9876500014'), (SELECT id FROM dealers WHERE name='Patil Electronics'), '2026-11-23', 'PE-2026-1205', '2028-11-22', NULL, NULL, 'warranty-photos/LUM-PR-PST-261117-0001-product.jpg', 'warranty-photos/LUM-PR-PST-261117-0001-serial.jpg', 'warranty-photos/LUM-PR-PST-261117-0001-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-WBR-261117-0001'), (SELECT id FROM customers WHERE mobile='9876500015'), (SELECT id FROM dealers WHERE name='Sharma Traders'), '2026-11-23', 'ST-2026-0450', '2028-11-22', NULL, NULL, 'warranty-photos/LUM-PR-WBR-261117-0001-product.jpg', 'warranty-photos/LUM-PR-WBR-261117-0001-serial.jpg', 'warranty-photos/LUM-PR-WBR-261117-0001-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-IRH-261118-0001'), (SELECT id FROM customers WHERE mobile='9876500016'), (SELECT id FROM dealers WHERE name='City Electricals'), '2026-11-24', 'CE-2026-0780', '2028-11-23', NULL, NULL, 'warranty-photos/LUM-PR-IRH-261118-0001-product.jpg', 'warranty-photos/LUM-PR-IRH-261118-0001-serial.jpg', 'warranty-photos/LUM-PR-IRH-261118-0001-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-ESP-261118-0001'), (SELECT id FROM customers WHERE mobile='9876500017'), (SELECT id FROM dealers WHERE name='Nashik Home Appliances'), '2026-11-24', 'NHA-2026-0338', '2028-11-23', NULL, NULL, 'warranty-photos/LUM-PR-ESP-261118-0001-product.jpg', 'warranty-photos/LUM-PR-ESP-261118-0001-serial.jpg', 'warranty-photos/LUM-PR-ESP-261118-0001-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-MCP-261118-0001'), (SELECT id FROM customers WHERE mobile='9876500018'), (SELECT id FROM dealers WHERE name='Patil Electronics'), '2026-06-10', 'PE-2026-0901', '2028-06-09', '2031-06-09', '2028-06-09', 'warranty-photos/LUM-PR-MCP-261118-0001-product.jpg', 'warranty-photos/LUM-PR-MCP-261118-0001-serial.jpg', 'warranty-photos/LUM-PR-MCP-261118-0001-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-MCP-261118-0003'), (SELECT id FROM customers WHERE mobile='9876500025'), (SELECT id FROM dealers WHERE name='Shree Ganesh Electricals'), '2026-11-20', 'SGE-2026-0201', '2028-11-19', '2031-11-19', '2028-11-19', 'warranty-photos/LUM-PR-MCP-261118-0003-product.jpg', 'warranty-photos/LUM-PR-MCP-261118-0003-serial.jpg', 'warranty-photos/LUM-PR-MCP-261118-0003-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-ICO-261119-0001'), (SELECT id FROM customers WHERE mobile='9876500019'), (SELECT id FROM dealers WHERE name='Om Sai Traders'), '2026-11-24', 'OST-2026-0112', '2027-11-23', NULL, NULL, 'warranty-photos/LUM-PR-ICO-261119-0001-product.jpg', 'warranty-photos/LUM-PR-ICO-261119-0001-serial.jpg', 'warranty-photos/LUM-PR-ICO-261119-0001-card.jpg', 'active'),
    ((SELECT id FROM serials WHERE serial_no='LUM-PR-ICO-261119-0002'), (SELECT id FROM customers WHERE mobile='9876500020'), (SELECT id FROM dealers WHERE name='City Electricals'), '2024-11-24', 'CE-2024-0501', '2025-11-23', NULL, NULL, 'warranty-photos/LUM-PR-ICO-261119-0002-product.jpg', 'warranty-photos/LUM-PR-ICO-261119-0002-serial.jpg', 'warranty-photos/LUM-PR-ICO-261119-0002-card.jpg', 'expired');

-- ----------------------------------------------------------------------------
-- Problems (owner-managed list)
-- ----------------------------------------------------------------------------
INSERT INTO problems (product_id, label) VALUES
    ((SELECT id FROM products WHERE code='CF'), 'Fan not working'),
    ((SELECT id FROM products WHERE code='CF'), 'Fan running slow'),
    ((SELECT id FROM products WHERE code='CF'), 'Noise / vibration'),
    ((SELECT id FROM products WHERE code='CF'), 'Fan not starting'),
    ((SELECT id FROM products WHERE code='CF'), 'Remote not working'),
    ((SELECT id FROM products WHERE code='TF'), 'Table fan not working'),
    ((SELECT id FROM products WHERE code='TF'), 'Table fan running slow'),
    ((SELECT id FROM products WHERE code='PF'), 'Pedestal fan not working'),
    ((SELECT id FROM products WHERE code='WF'), 'Wall fan not working'),
    ((SELECT id FROM products WHERE code='IR'), 'Rod not heating'),
    ((SELECT id FROM products WHERE code='EI'), 'Iron not heating'),
    ((SELECT id FROM products WHERE code='MX'), 'Mixer not working'),
    ((SELECT id FROM products WHERE code='MX'), 'Mixer jar leaking'),
    ((SELECT id FROM products WHERE code='IC'), 'Induction not switching on'),
    ((SELECT id FROM products WHERE code='IC'), 'Induction heating issue');

-- ----------------------------------------------------------------------------
-- Complaints (11) — one in EVERY status, plus the SLA-overrun case.
-- Worked example (exact): LUM-CMP-2027-00142, Ramesh Patil, "Fan not
-- working", Ahilyanagar centre, Suresh Jadhav, capacitor replaced,
-- Happy Code verified, closed, Rs 180 payment Pending, 5-star feedback.
-- SLA-overrun is a condition, not a status: LUM-CMP-2027-00152 is
-- in_progress with sla_deadline 23 Nov 2026 (already passed).
-- ----------------------------------------------------------------------------
INSERT INTO complaints (complaint_no, serial_id, warranty_id, customer_id, centre_id, technician_id, problem_id, problem_text, status, sla_deadline, sla_hours, distance_band, house, area, city, district, state, pin_code, created_at, closed_at, delay_reason, cancel_reason, reopen_reason, happy_code_hash, happy_code_attempts, created_via) VALUES
    ('LUM-CMP-2027-00142',
     (SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0001'),
     (SELECT id FROM warranties WHERE serial_id=(SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0001')),
     (SELECT id FROM customers WHERE mobile='9876500010'),
     (SELECT id FROM centres WHERE city='Ahilyanagar'),
     (SELECT id FROM staff_users WHERE email='tech.suresh@lumovir.demo'),
     (SELECT id FROM problems WHERE label='Fan not working' AND product_id=(SELECT id FROM products WHERE code='CF')),
     'Fan not working', 'closed', '2026-11-25 10:30:00+05:30', 72, 'local',
     'Flat 201, Shanti Heights', 'Savedi', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414001',
     '2026-11-22 10:30:00+05:30', '2026-11-25 15:00:00+05:30', NULL, NULL, NULL,
     '$2b$12$IrxvF3j3MRPFtYrx0cjGdOcve4xxPTYYUOQNJfx2kBLk1L.kIFt6y', 0, 'website'),
    ('LUM-CMP-2027-00143',
     (SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0002'),
     (SELECT id FROM warranties WHERE serial_id=(SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0002')),
     (SELECT id FROM customers WHERE mobile='9876500011'),
     (SELECT id FROM centres WHERE city='Pune'),
     NULL,
     (SELECT id FROM problems WHERE label='Fan running slow' AND product_id=(SELECT id FROM products WHERE code='CF')),
     'Fan running slow', 'registered', '2026-11-29 09:00:00+05:30', 72, 'local',
     'House 12, Lane 3', 'Kothrud', 'Pune', 'Pune', 'Maharashtra', '411001',
     '2026-11-26 09:00:00+05:30', NULL, NULL, NULL, NULL, NULL, 0, 'website'),
    ('LUM-CMP-2027-00144',
     (SELECT id FROM serials WHERE serial_no='LUM-SG-ACF-261116-0001'),
     (SELECT id FROM warranties WHERE serial_id=(SELECT id FROM serials WHERE serial_no='LUM-SG-ACF-261116-0001')),
     (SELECT id FROM customers WHERE mobile='9876500012'),
     (SELECT id FROM centres WHERE city='Mumbai'),
     NULL,
     (SELECT id FROM problems WHERE label='Noise / vibration' AND product_id=(SELECT id FROM products WHERE code='CF')),
     'Fan making noise', 'centre_assigned', '2026-11-28 11:00:00+05:30', 72, 'local',
     'Flat 5, Sea View', 'Fort', 'Mumbai', 'Mumbai', 'Maharashtra', '400001',
     '2026-11-25 11:00:00+05:30', NULL, NULL, NULL, NULL, NULL, 0, 'phone'),
    ('LUM-CMP-2027-00145',
     (SELECT id FROM serials WHERE serial_no='LUM-PR-PST-261117-0001'),
     (SELECT id FROM warranties WHERE serial_id=(SELECT id FROM serials WHERE serial_no='LUM-PR-PST-261117-0001')),
     (SELECT id FROM customers WHERE mobile='9876500014'),
     (SELECT id FROM centres WHERE city='Ahilyanagar'),
     (SELECT id FROM staff_users WHERE email='tech.suresh@lumovir.demo'),
     (SELECT id FROM problems WHERE label='Pedestal fan not working' AND product_id=(SELECT id FROM products WHERE code='PF')),
     'Pedestal fan not working', 'technician_assigned', '2026-11-28 12:00:00+05:30', 72, 'local',
     'Flat 301, Sunrise Apt', 'Savedi', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414002',
     '2026-11-25 12:00:00+05:30', NULL, NULL, NULL, NULL, NULL, 0, 'website'),
    ('LUM-CMP-2027-00146',
     (SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0004'),
     (SELECT id FROM warranties WHERE serial_id=(SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0004')),
     (SELECT id FROM customers WHERE mobile='9876500022'),
     (SELECT id FROM centres WHERE city='Ahilyanagar'),
     (SELECT id FROM staff_users WHERE email='tech.suresh@lumovir.demo'),
     (SELECT id FROM problems WHERE label='Fan not starting' AND product_id=(SELECT id FROM products WHERE code='CF')),
     'Fan not starting', 'in_progress', '2026-11-28 13:00:00+05:30', 72, 'local',
     'Flat 401, Sai Darshan', 'Savedi', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414001',
     '2026-11-25 13:00:00+05:30', NULL, NULL, NULL, NULL, NULL, 0, 'website'),
    ('LUM-CMP-2027-00147',
     (SELECT id FROM serials WHERE serial_no='LUM-SG-ACF-261116-0002'),
     (SELECT id FROM warranties WHERE serial_id=(SELECT id FROM serials WHERE serial_no='LUM-SG-ACF-261116-0002')),
     (SELECT id FROM customers WHERE mobile='9876500023'),
     (SELECT id FROM centres WHERE city='Ahilyanagar'),
     (SELECT id FROM staff_users WHERE email='tech.suresh@lumovir.demo'),
     (SELECT id FROM problems WHERE label='Fan running slow' AND product_id=(SELECT id FROM products WHERE code='CF')),
     'Fan running slow', 'service_completed', '2026-11-28 14:00:00+05:30', 72, 'local',
     'House 15, CIDCO', 'Savedi', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414001',
     '2026-11-25 14:00:00+05:30', NULL, NULL, NULL, NULL,
     '$2b$12$tvJedCsrw8cOKFXqPlX53OoAury4.8zisSqHYb6okeAW0XxkZu/Iu', 2, 'website'),
    ('LUM-CMP-2027-00148',
     (SELECT id FROM serials WHERE serial_no='LUM-PR-TCA-261117-0002'),
     (SELECT id FROM warranties WHERE serial_id=(SELECT id FROM serials WHERE serial_no='LUM-PR-TCA-261117-0002')),
     (SELECT id FROM customers WHERE mobile='9876500024'),
     (SELECT id FROM centres WHERE city='Ahilyanagar'),
     (SELECT id FROM staff_users WHERE email='tech.suresh@lumovir.demo'),
     (SELECT id FROM problems WHERE label='Table fan not working' AND product_id=(SELECT id FROM products WHERE code='TF')),
     'Table fan not working', 'closed', '2026-11-27 10:00:00+05:30', 72, 'local',
     'Flat 208, Krishna Apt', 'Savedi', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414001',
     '2026-11-24 10:00:00+05:30', '2026-11-24 17:30:00+05:30', NULL, NULL, NULL,
     '$2b$12$IrxvF3j3MRPFtYrx0cjGdOcve4xxPTYYUOQNJfx2kBLk1L.kIFt6y', 0, 'phone'),
    ('LUM-CMP-2027-00149',
     (SELECT id FROM serials WHERE serial_no='LUM-PR-TCA-261117-0001'),
     (SELECT id FROM warranties WHERE serial_id=(SELECT id FROM serials WHERE serial_no='LUM-PR-TCA-261117-0001')),
     (SELECT id FROM customers WHERE mobile='9876500013'),
     (SELECT id FROM centres WHERE city='Nashik'),
     NULL,
     (SELECT id FROM problems WHERE label='Table fan not working' AND product_id=(SELECT id FROM products WHERE code='TF')),
     'Table fan stopped after one week', 'reopened', '2026-11-28 15:00:00+05:30', 72, 'local',
     'House 8, MG Road', 'College Road', 'Nashik', 'Nashik', 'Maharashtra', '422001',
     '2026-11-25 15:00:00+05:30', NULL, NULL, NULL, 'Fan stopped again after first repair', NULL, 0, 'website'),
    ('LUM-CMP-2027-00150',
     (SELECT id FROM serials WHERE serial_no='LUM-PR-IRH-261118-0001'),
     (SELECT id FROM warranties WHERE serial_id=(SELECT id FROM serials WHERE serial_no='LUM-PR-IRH-261118-0001')),
     (SELECT id FROM customers WHERE mobile='9876500016'),
     (SELECT id FROM centres WHERE city='Mumbai'),
     NULL,
     (SELECT id FROM problems WHERE label='Rod not heating' AND product_id=(SELECT id FROM products WHERE code='IR')),
     'Rod not heating', 'cancelled', '2026-11-28 16:00:00+05:30', 72, 'local',
     'Flat 11, Palm Court', 'Andheri', 'Mumbai', 'Mumbai', 'Maharashtra', '400001',
     '2026-11-25 16:00:00+05:30', NULL, NULL, 'Customer withdrew the complaint', NULL, NULL, 0, 'phone'),
    ('LUM-CMP-2027-00151',
     (SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0003'),
     (SELECT id FROM warranties WHERE serial_id=(SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0003')),
     (SELECT id FROM customers WHERE mobile='9876500021'),
     NULL,
     NULL,
     (SELECT id FROM problems WHERE label='Fan not working' AND product_id=(SELECT id FROM products WHERE code='CF')),
     'Fan not working', 'registered', '2026-11-29 09:30:00+05:30', 72, NULL,
     'House 9, Station Road', 'Karad', 'Karad', 'Satara', 'Maharashtra', '413001',
     '2026-11-26 09:30:00+05:30', NULL, NULL, NULL, NULL, NULL, 0, 'website'),
    ('LUM-CMP-2027-00152',
     (SELECT id FROM serials WHERE serial_no='LUM-PR-MCP-261118-0003'),
     (SELECT id FROM warranties WHERE serial_id=(SELECT id FROM serials WHERE serial_no='LUM-PR-MCP-261118-0003')),
     (SELECT id FROM customers WHERE mobile='9876500025'),
     (SELECT id FROM centres WHERE city='Ahilyanagar'),
     (SELECT id FROM staff_users WHERE email='tech.suresh@lumovir.demo'),
     (SELECT id FROM problems WHERE label='Mixer not working' AND product_id=(SELECT id FROM products WHERE code='MX')),
     'Mixer not working', 'in_progress', '2026-11-23 09:00:00+05:30', 72, 'local',
     'House 6, Pipeline Road', 'Savedi', 'Ahilyanagar', 'Ahilyanagar', 'Maharashtra', '414001',
     '2026-11-20 09:00:00+05:30', NULL, 'Part awaited from warehouse', NULL, NULL, NULL, 0, 'website');

INSERT INTO complaint_sequences (id, last_seq) VALUES (1, 152)
ON CONFLICT (id) DO NOTHING;

-- Complaint timeline events
INSERT INTO complaint_events (complaint_id, step, note, actor_name) VALUES
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'), 'Registered', 'Complaint registered on website', 'Ramesh Patil'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'), 'Centre Assigned', 'Assigned to Ahilyanagar Service Centre (PIN 414001)', 'Owner'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'), 'Technician Assigned', 'Assigned to Suresh Jadhav', 'Ahilyanagar Centre Admin'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'), 'In Progress', 'Technician visited, capacitor found faulty', 'Suresh Jadhav'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'), 'Service Completed', 'Capacitor replaced, fan working', 'Suresh Jadhav'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'), 'Closed', 'Happy Code verified by customer', 'Suresh Jadhav'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00143'), 'Registered', 'Complaint registered on website', 'Sunita Deshmukh'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00144'), 'Registered', 'Complaint registered by Customer Care on phone', 'Customer Care'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00144'), 'Centre Assigned', 'Assigned to Mumbai Service Centre (PIN 400001)', 'Owner'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00145'), 'Registered', 'Complaint registered on website', 'Vikram Singh'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00145'), 'Centre Assigned', 'Assigned to Ahilyanagar Service Centre', 'Owner'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00145'), 'Technician Assigned', 'Assigned to Suresh Jadhav', 'Ahilyanagar Centre Admin'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00146'), 'Registered', 'Complaint registered on website', 'Deepak Pawar'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00146'), 'Technician Assigned', 'Assigned to Suresh Jadhav', 'Ahilyanagar Centre Admin'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00146'), 'In Progress', 'Technician visit in progress', 'Suresh Jadhav'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00147'), 'Registered', 'Complaint registered on website', 'Rohit Kale'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00147'), 'Service Completed', 'Capacitor replaced, awaiting Happy Code', 'Suresh Jadhav'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00148'), 'Registered', 'Complaint registered by Customer Care on phone', 'Customer Care'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00148'), 'Closed', 'Happy Code verified by customer', 'Suresh Jadhav'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00149'), 'Registered', 'Complaint registered on website', 'Priya Nair'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00149'), 'Closed', 'First service completed and closed', 'Nashik Service Centre'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00149'), 'Reopened', 'Fan stopped again after first repair', 'Owner'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00150'), 'Registered', 'Complaint registered by Customer Care on phone', 'Customer Care'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00150'), 'Cancelled', 'Customer withdrew the complaint', 'Owner'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00151'), 'Registered', 'Complaint registered on website — PIN 413001 has no centre mapping', 'Neha Reddy'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00152'), 'Registered', 'Complaint registered on website', 'Manoj Shinde'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00152'), 'In Progress', 'Service started; part awaited from warehouse', 'Suresh Jadhav');

-- Service reports (compulsory before completion)
INSERT INTO service_reports (complaint_id, problem_found, work_done, remarks, completion_datetime, entered_by, entered_by_role) VALUES
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'), 'Capacitor faulty', 'Capacitor 2.5uF replaced, fan tested on all speeds', 'Fan working normally now', '2026-11-25 14:30:00+05:30', 'Suresh Jadhav', 'technician'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00147'), 'Capacitor faulty', 'Capacitor 3.15uF replaced, fan tested', 'Awaiting Happy Code from customer', '2026-11-25 16:00:00+05:30', 'Suresh Jadhav', 'technician'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00148'), 'Motor winding weak', 'Fan serviced, remote checked, tested OK', 'Customer satisfied', '2026-11-24 17:00:00+05:30', 'Suresh Jadhav', 'technician');

-- Part usages on jobs
INSERT INTO part_usages (complaint_id, part_id, qty, used_by) VALUES
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'), (SELECT id FROM parts WHERE code='CAP-25'), 1, 'Suresh Jadhav'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00147'), (SELECT id FROM parts WHERE code='CAP-315'), 1, 'Suresh Jadhav'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00148'), (SELECT id FROM parts WHERE code='REM-01'), 1, 'Suresh Jadhav');

-- ----------------------------------------------------------------------------
-- Stock requests, challans, discrepancy reports
-- ----------------------------------------------------------------------------
INSERT INTO stock_requests (centre_id, part_id, qty, status, created_by) VALUES
    ((SELECT id FROM centres WHERE city='Ahilyanagar'), (SELECT id FROM parts WHERE code='CAP-25'), 20, 'received', 'Ahilyanagar Centre Admin'),
    ((SELECT id FROM centres WHERE city='Pune'), (SELECT id FROM parts WHERE code='CAP-315'), 10, 'requested', 'Pune Centre Admin'),
    ((SELECT id FROM centres WHERE city='Nashik'), (SELECT id FROM parts WHERE code='BLD-SET'), 5, 'approved', 'Nashik Service Centre');

INSERT INTO challans (challan_no, type, centre_id, part_id, qty_good, qty_defective, status, related_request_id, created_by) VALUES
    ('LUM-CH-2026-0001', 'transfer', (SELECT id FROM centres WHERE city='Ahilyanagar'), (SELECT id FROM parts WHERE code='CAP-25'), 20, 0, 'confirmed', (SELECT id FROM stock_requests WHERE centre_id=(SELECT id FROM centres WHERE city='Ahilyanagar') AND part_id=(SELECT id FROM parts WHERE code='CAP-25')), 'Owner'),
    ('LUM-CH-2026-0002', 'return', (SELECT id FROM centres WHERE city='Ahilyanagar'), (SELECT id FROM parts WHERE code='CAP-315'), 0, 2, 'received', NULL, 'Ahilyanagar Centre Admin'),
    ('LUM-CH-2026-0003', 'transfer', (SELECT id FROM centres WHERE city='Nashik'), (SELECT id FROM parts WHERE code='BLD-SET'), 5, 0, 'created', (SELECT id FROM stock_requests WHERE centre_id=(SELECT id FROM centres WHERE city='Nashik') AND part_id=(SELECT id FROM parts WHERE code='BLD-SET')), 'Owner');

INSERT INTO challan_sequences (id, last_seq) VALUES (1, 3)
ON CONFLICT (id) DO NOTHING;

INSERT INTO discrepancy_reports (challan_id, expected_qty, received_qty, note, status) VALUES
    ((SELECT id FROM challans WHERE challan_no='LUM-CH-2026-0001'), 20, 18, 'Centre received 18 of 20 capacitors; 2 short', 'open');

-- ----------------------------------------------------------------------------
-- Replacements — one requested, one issued (new serial LUM-PR-BCF-261120-0006,
-- warranty = remaining warranty of the original, expiry 19 Nov 2028)
-- ----------------------------------------------------------------------------
INSERT INTO replacements (complaint_id, old_serial_id, new_serial_id, reason, photos, inspection, status, decided_by) VALUES
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00149'),
     (SELECT id FROM serials WHERE serial_no='LUM-PR-TCA-261117-0001'), NULL,
     'Motor burnt out twice; unit not repairable', 'complaint-photos/LUM-CMP-2027-00149-replacement-1.jpg',
     'Motor winding burnt, jar and body OK', 'requested', NULL),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00146'),
     (SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0004'),
     (SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261120-0006'),
     'Fan motor failed within warranty and cannot be repaired', 'complaint-photos/LUM-CMP-2027-00146-replacement-1.jpg',
     'Motor failed, blades and body in good condition', 'issued', 'Owner');

-- ----------------------------------------------------------------------------
-- Payments — DEMO SAMPLE rows only (notes say so; no real reference IDs).
-- Worked example: LUM-CMP-2027-00142, Rs 180 (local), status Pending.
-- ----------------------------------------------------------------------------
INSERT INTO payments (complaint_id, centre_id, amount, status, mode, reference_id, approved_by, paid_by, notes) VALUES
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'),
     (SELECT id FROM centres WHERE city='Ahilyanagar'), 180, 'pending', NULL, NULL, NULL, NULL,
     'Demo sample — no real payment; demo data only.'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00148'),
     (SELECT id FROM centres WHERE city='Ahilyanagar'), 180, 'paid', 'Cash', NULL, 'Owner', 'Owner',
     'Demo sample — no real payment; demo data only.');

-- ----------------------------------------------------------------------------
-- Feedback — worked example: 5 stars for LUM-CMP-2027-00142
-- ----------------------------------------------------------------------------
INSERT INTO feedback (complaint_id, centre_id, stars, comment, source) VALUES
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'), (SELECT id FROM centres WHERE city='Ahilyanagar'), 5, 'Very quick service, fan working well. Thank you!', 'portal'),
    ((SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00148'), (SELECT id FROM centres WHERE city='Ahilyanagar'), 4, 'Good service, technician was polite.', 'portal');

-- ----------------------------------------------------------------------------
-- Notifications — ALL demo_not_connected (no WhatsApp/SMS gateway connected)
-- ----------------------------------------------------------------------------
INSERT INTO notifications (channel, recipient_mobile, event, message, status, complaint_id) VALUES
    ('whatsapp', '9876500010', 'Complaint Registered', 'Your complaint LUM-CMP-2027-00142 has been registered.', 'demo_not_connected', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142')),
    ('whatsapp', '9876500010', 'Technician Assigned', 'Technician Suresh Jadhav has been assigned to your complaint LUM-CMP-2027-00142.', 'demo_not_connected', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142')),
    ('sms', '9876500010', 'Service Completed', 'Service completed for LUM-CMP-2027-00142. Your Happy Code has been shared in the customer portal (demo).', 'demo_not_connected', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142')),
    ('whatsapp', '9876500010', 'Complaint Closed', 'Your complaint LUM-CMP-2027-00142 is closed. Please rate our service.', 'demo_not_connected', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142')),
    ('whatsapp', '9876500011', 'Complaint Registered', 'Your complaint LUM-CMP-2027-00143 has been registered.', 'demo_not_connected', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00143')),
    ('whatsapp', '9876500021', 'Complaint Registered', 'Your complaint LUM-CMP-2027-00151 has been registered. A service centre will be assigned shortly.', 'demo_not_connected', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00151')),
    ('sms', '9876500025', 'SLA Overrun', 'Your complaint LUM-CMP-2027-00152 is delayed; the service centre has been reminded.', 'demo_not_connected', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00152')),
    ('whatsapp', '9876500023', 'Service Completed', 'Service completed for LUM-CMP-2027-00147. Your Happy Code has been shared in the customer portal (demo).', 'demo_not_connected', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00147'));

-- ----------------------------------------------------------------------------
-- Alerts — one of each type
-- ----------------------------------------------------------------------------
INSERT INTO alerts (type, title, related_type, related_id, is_read) VALUES
    ('sla_overrun', 'SLA overrun: complaint LUM-CMP-2027-00152 is past its 72-hour deadline', 'complaint', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00152'), FALSE),
    ('happy_code_failure', 'Happy Code: 2 wrong attempts on complaint LUM-CMP-2027-00147', 'complaint', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00147'), FALSE),
    ('stock_discrepancy', 'Stock discrepancy on challan LUM-CH-2026-0001: expected 20, received 18', 'challan', (SELECT id FROM challans WHERE challan_no='LUM-CH-2026-0001'), FALSE),
    ('pending_requests', 'Pending stock request from Pune Service Centre: 10 x Capacitor 3.15uF', 'stock_request', (SELECT id FROM stock_requests WHERE centre_id=(SELECT id FROM centres WHERE city='Pune') AND part_id=(SELECT id FROM parts WHERE code='CAP-315')), FALSE),
    ('replacement_pending', 'Replacement approval pending for complaint LUM-CMP-2027-00149', 'replacement', (SELECT id FROM replacements WHERE complaint_id=(SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00149')), FALSE),
    ('failed_notification', 'Demo notification could not be delivered (no WhatsApp/SMS gateway connected)', 'notification', NULL, FALSE),
    ('unassigned', 'Unassigned complaint LUM-CMP-2027-00151: PIN 413001 has no service centre mapping', 'complaint', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00151'), FALSE);

-- ----------------------------------------------------------------------------
-- Activity log (sample rows; append-only in schema)
-- ----------------------------------------------------------------------------
INSERT INTO activity_log (actor_name, actor_role, action, related_type, related_id, old_value, new_value) VALUES
    ('Owner', 'owner', 'Staff login', 'staff_user', (SELECT id FROM staff_users WHERE email='owner@lumovir.demo'), NULL, 'Login successful'),
    ('Owner', 'owner', 'Serial batch generated', 'serial_batch', (SELECT id FROM serial_batches WHERE batch_no='B-1042'), NULL, 'Batch B-1042, 500 serials, model BCF'),
    ('Ramesh Patil', 'customer', 'Warranty registered', 'warranty', (SELECT id FROM warranties WHERE serial_id=(SELECT id FROM serials WHERE serial_no='LUM-PR-BCF-261116-0001')), NULL, 'Serial LUM-PR-BCF-261116-0001, expiry 2028-11-19'),
    ('Ramesh Patil', 'customer', 'Complaint created', 'complaint', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'), NULL, 'LUM-CMP-2027-00142, Fan not working'),
    ('Ahilyanagar Centre Admin', 'centre_admin', 'Technician assigned', 'complaint', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'), 'Unassigned', 'Suresh Jadhav'),
    ('Suresh Jadhav', 'technician', 'Service report submitted', 'complaint', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'), 'In Progress', 'Service Completed'),
    ('Suresh Jadhav', 'technician', 'Happy Code verified', 'complaint', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00142'), 'Service Completed', 'Closed'),
    ('Owner', 'owner', 'Replacement approved', 'replacement', (SELECT id FROM replacements WHERE complaint_id=(SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00146')), 'requested', 'issued'),
    ('Owner', 'owner', 'Payment marked paid (demo sample)', 'payment', (SELECT id FROM payments WHERE complaint_id=(SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00148')), 'approved', 'paid'),
    ('Owner', 'owner', 'Complaint reopened', 'complaint', (SELECT id FROM complaints WHERE complaint_no='LUM-CMP-2027-00149'), 'closed', 'reopened');

-- ----------------------------------------------------------------------------
-- Settings — contact details (owner-editable in the app)
-- ----------------------------------------------------------------------------
INSERT INTO settings (key, value, updated_by) VALUES
    ('company_name', 'LUMOVIR', 'Owner'),
    ('care_mobile', '9876500090', 'Owner'),
    ('whatsapp_number', '9876500090', 'Owner'),
    ('contact_email', 'care@lumovir.demo', 'Owner'),
    ('office_address', 'LUMOVIR Service Office, MG Road, Ahilyanagar, Maharashtra 414001', 'Owner'),
    ('support_hours', 'Mon–Sat, 9:00 AM – 6:00 PM', 'Owner')
ON CONFLICT (key) DO NOTHING;

COMMIT;

-- ----------------------------------------------------------------------------
-- Reset identity sequences so later inserts (via the app) do not collide
-- with the seeded rows above. Safe to run after the transaction.
-- ----------------------------------------------------------------------------
SELECT setval(pg_get_serial_sequence('products', 'id'), (SELECT MAX(id) FROM products));
SELECT setval(pg_get_serial_sequence('models', 'id'), (SELECT MAX(id) FROM models));
SELECT setval(pg_get_serial_sequence('dealers', 'id'), (SELECT MAX(id) FROM dealers));
SELECT setval(pg_get_serial_sequence('centres', 'id'), (SELECT MAX(id) FROM centres));
SELECT setval(pg_get_serial_sequence('pin_mappings', 'id'), (SELECT MAX(id) FROM pin_mappings));
SELECT setval(pg_get_serial_sequence('parts', 'id'), (SELECT MAX(id) FROM parts));
SELECT setval(pg_get_serial_sequence('warehouse_purchases', 'id'), (SELECT MAX(id) FROM warehouse_purchases));
SELECT setval(pg_get_serial_sequence('staff_users', 'id'), (SELECT MAX(id) FROM staff_users));
SELECT setval(pg_get_serial_sequence('staff_otps', 'id'), (SELECT MAX(id) FROM staff_otps));
SELECT setval(pg_get_serial_sequence('customers', 'id'), (SELECT MAX(id) FROM customers));
SELECT setval(pg_get_serial_sequence('serial_batches', 'id'), (SELECT MAX(id) FROM serial_batches));
SELECT setval(pg_get_serial_sequence('serials', 'id'), (SELECT MAX(id) FROM serials));
SELECT setval(pg_get_serial_sequence('warranties', 'id'), (SELECT MAX(id) FROM warranties));
SELECT setval(pg_get_serial_sequence('problems', 'id'), (SELECT MAX(id) FROM problems));
SELECT setval(pg_get_serial_sequence('complaints', 'id'), (SELECT MAX(id) FROM complaints));
SELECT setval(pg_get_serial_sequence('complaint_events', 'id'), (SELECT MAX(id) FROM complaint_events));
SELECT setval(pg_get_serial_sequence('service_reports', 'id'), (SELECT MAX(id) FROM service_reports));
SELECT setval(pg_get_serial_sequence('part_usages', 'id'), (SELECT MAX(id) FROM part_usages));
SELECT setval(pg_get_serial_sequence('stock_requests', 'id'), (SELECT MAX(id) FROM stock_requests));
SELECT setval(pg_get_serial_sequence('challans', 'id'), (SELECT MAX(id) FROM challans));
SELECT setval(pg_get_serial_sequence('discrepancy_reports', 'id'), (SELECT MAX(id) FROM discrepancy_reports));
SELECT setval(pg_get_serial_sequence('replacements', 'id'), (SELECT MAX(id) FROM replacements));
SELECT setval(pg_get_serial_sequence('payments', 'id'), (SELECT MAX(id) FROM payments));
SELECT setval(pg_get_serial_sequence('feedback', 'id'), (SELECT MAX(id) FROM feedback));
SELECT setval(pg_get_serial_sequence('notifications', 'id'), (SELECT MAX(id) FROM notifications));
SELECT setval(pg_get_serial_sequence('alerts', 'id'), (SELECT MAX(id) FROM alerts));
SELECT setval(pg_get_serial_sequence('activity_log', 'id'), (SELECT MAX(id) FROM activity_log));
