-- GLGS LLP jewellery software: MySQL schema. Money in paise (BIGINT), weight in milligram (INT).
-- Login is Clerk (email + 2FA). A user row links a Clerk account to a role by email.
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(190) NOT NULL UNIQUE,
  clerk_id VARCHAR(64) NULL UNIQUE,
  name VARCHAR(120) NOT NULL DEFAULT '',
  role ENUM('owner','staff','ca') NOT NULL,
  active TINYINT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS settings (k VARCHAR(60) PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rates (
  metal ENUM('gold','silver') NOT NULL, purity VARCHAR(10) NOT NULL,
  paise_per_g BIGINT NOT NULL, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (metal, purity)
);
CREATE TABLE IF NOT EXISTS rate_history (
  id INT AUTO_INCREMENT PRIMARY KEY, at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  metal VARCHAR(10), purity VARCHAR(10), paise_per_g BIGINT, user_id INT
);
CREATE TABLE IF NOT EXISTS counters (series VARCHAR(30) PRIMARY KEY, n INT NOT NULL);
CREATE TABLE IF NOT EXISTS parties (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL, mobile VARCHAR(15) NOT NULL UNIQUE,
  address VARCHAR(255) DEFAULT '', gstin VARCHAR(15) DEFAULT '', state_code VARCHAR(2) DEFAULT '',
  pan VARCHAR(10) DEFAULT '', created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS invoices (
  id INT AUTO_INCREMENT PRIMARY KEY,
  kind ENUM('invoice','quotation') NOT NULL,
  number VARCHAR(20) NOT NULL UNIQUE,
  date DATE NOT NULL,
  party_id INT NULL,
  customer_name VARCHAR(120) DEFAULT '', mobile VARCHAR(15) DEFAULT '',
  address VARCHAR(255) DEFAULT '', gstin VARCHAR(15) DEFAULT '', pan VARCHAR(10) DEFAULT '',
  state_code VARCHAR(2) DEFAULT '',
  taxable BIGINT NOT NULL, cgst BIGINT NOT NULL, sgst BIGINT NOT NULL, igst BIGINT NOT NULL,
  round_off BIGINT NOT NULL, total BIGINT NOT NULL, old_value BIGINT NOT NULL,
  payable BIGINT NOT NULL, udhaar BIGINT NOT NULL DEFAULT 0, due_date DATE NULL,
  status ENUM('active','cancelled','converted','returned') NOT NULL DEFAULT 'active',
  cancel_reason VARCHAR(255) DEFAULT '', cancelled_by INT NULL, cancelled_at DATETIME NULL,
  valid_days INT DEFAULT 0, converted_to INT NULL, from_quotation INT NULL,
  data JSON NOT NULL,
  user_id INT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  edited_at DATETIME NULL, edited_by INT NULL,
  INDEX (date), INDEX (party_id)
);
CREATE TABLE IF NOT EXISTS purchases (
  id INT AUTO_INCREMENT PRIMARY KEY,
  number VARCHAR(20) NOT NULL UNIQUE, date DATE NOT NULL, party_id INT NULL,
  name VARCHAR(120) NOT NULL, mobile VARCHAR(15) NOT NULL, id_last4 VARCHAR(4) DEFAULT '',
  test_method VARCHAR(20) DEFAULT '', data JSON NOT NULL, total BIGINT NOT NULL,
  status ENUM('active','cancelled') NOT NULL DEFAULT 'active',
  user_id INT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  edited_at DATETIME NULL, edited_by INT NULL, INDEX (date)
);
-- Every rupee in or out. direction: in = shop received, out = shop paid.
CREATE TABLE IF NOT EXISTS payments (
  id INT AUTO_INCREMENT PRIMARY KEY, date DATE NOT NULL,
  party_id INT NULL, invoice_id INT NULL, purchase_id INT NULL,
  direction ENUM('in','out') NOT NULL, mode VARCHAR(12) NOT NULL, amount BIGINT NOT NULL,
  note VARCHAR(255) DEFAULT '', cancelled TINYINT NOT NULL DEFAULT 0,
  user_id INT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX (date)
);
-- Party khata. debit = party owes shop, credit = shop owes party / party paid.
CREATE TABLE IF NOT EXISTS ledger (
  id INT AUTO_INCREMENT PRIMARY KEY, date DATE NOT NULL, party_id INT NOT NULL,
  ref_type VARCHAR(20) NOT NULL, ref_no VARCHAR(30) DEFAULT '', invoice_id INT NULL,
  debit BIGINT NOT NULL DEFAULT 0, credit BIGINT NOT NULL DEFAULT 0, due_date DATE NULL,
  note VARCHAR(255) DEFAULT '', import_batch INT NULL,
  user_id INT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX (party_id)
);
CREATE TABLE IF NOT EXISTS girvi (
  id INT AUTO_INCREMENT PRIMARY KEY, old_no VARCHAR(30) NOT NULL UNIQUE, party_id INT NULL,
  name VARCHAR(120) NOT NULL, mobile VARCHAR(15) DEFAULT '', address VARCHAR(255) DEFAULT '',
  date DATE NOT NULL, item VARCHAR(255) NOT NULL, metal VARCHAR(30) NOT NULL,
  gross_mg INT NOT NULL, net_mg INT NOT NULL, principal BIGINT NOT NULL,
  rate_bp INT NOT NULL, paid BIGINT NOT NULL DEFAULT 0,
  status ENUM('chalu','chhuda','neelam') NOT NULL, note VARCHAR(255) DEFAULT '',
  released_on DATE NULL, import_batch INT NULL
);
-- Girvi money: jama (interest/part payment), chhudana (final settlement), maafi (owner waived).
CREATE TABLE IF NOT EXISTS girvi_payments (
  id INT AUTO_INCREMENT PRIMARY KEY, girvi_id INT NOT NULL, date DATE NOT NULL,
  kind ENUM('jama','chhudana','maafi') NOT NULL, mode VARCHAR(12) DEFAULT '', amount BIGINT NOT NULL,
  note VARCHAR(255) DEFAULT '', payment_id INT NULL,
  user_id INT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX (girvi_id)
);
CREATE TABLE IF NOT EXISTS import_batches (
  id INT AUTO_INCREMENT PRIMARY KEY, kind VARCHAR(10) NOT NULL, rows_count INT NOT NULL,
  undone TINYINT NOT NULL DEFAULT 0, user_id INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Append-only: the app never updates or deletes rows here.
CREATE TABLE IF NOT EXISTS audit (
  id INT AUTO_INCREMENT PRIMARY KEY, at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  user_id INT NULL, action VARCHAR(40) NOT NULL, entity VARCHAR(30) DEFAULT '',
  entity_id VARCHAR(30) DEFAULT '', detail TEXT
);
-- Sales return of a whole bill on a later day (GST credit note). The bill stays in its month's GST; the note reduces the return month.
CREATE TABLE IF NOT EXISTS credit_notes (
  id INT AUTO_INCREMENT PRIMARY KEY, number VARCHAR(20) NOT NULL UNIQUE, date DATE NOT NULL,
  invoice_id INT NOT NULL UNIQUE, party_id INT NULL, reason VARCHAR(255) NOT NULL,
  taxable BIGINT NOT NULL, cgst BIGINT NOT NULL, sgst BIGINT NOT NULL, igst BIGINT NOT NULL, total BIGINT NOT NULL,
  refund BIGINT NOT NULL, data JSON NOT NULL,
  user_id INT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX (date)
);
-- Stock register: one row per piece. Selling a HUID on a bill marks it sold; cancel/return puts it back.
CREATE TABLE IF NOT EXISTS stock (
  id INT AUTO_INCREMENT PRIMARY KEY, huid VARCHAR(6) NULL UNIQUE,
  metal ENUM('gold','silver') NOT NULL, purity VARCHAR(10) NOT NULL, item VARCHAR(120) NOT NULL,
  pcs INT NOT NULL DEFAULT 1, gross_mg INT NOT NULL, less_mg INT NOT NULL DEFAULT 0, net_mg INT NOT NULL,
  note VARCHAR(255) DEFAULT '', status ENUM('in','sold','out','approval') NOT NULL DEFAULT 'in', invoice_id INT NULL,
  approval_name VARCHAR(120) DEFAULT '', approval_mobile VARCHAR(10) DEFAULT '', approval_date DATE NULL,
  user_id INT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX (status)
);

-- Udhaar follow-up diary: every WhatsApp reminder sent, every promise ("vaada") a party gives, and plain notes.
-- Money never changes here; payments still go through payments + ledger.
CREATE TABLE IF NOT EXISTS udhaar_followups (
  id INT AUTO_INCREMENT PRIMARY KEY, party_id INT NOT NULL, date DATE NOT NULL,
  kind ENUM('reminder','promise','note') NOT NULL,
  promise_date DATE NULL, promise_amount BIGINT NOT NULL DEFAULT 0,
  note VARCHAR(255) DEFAULT '', user_id INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX (party_id)
);

-- Karigar (goldsmith) khata: metal given and taken back by fine weight, labour owed in paise.
CREATE TABLE IF NOT EXISTS karigars (
  id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(120) NOT NULL, mobile VARCHAR(10) DEFAULT '', note VARCHAR(255) DEFAULT '',
  active TINYINT NOT NULL DEFAULT 1, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS karigar_txn (
  id INT AUTO_INCREMENT PRIMARY KEY, karigar_id INT NOT NULL, date DATE NOT NULL,
  kind ENUM('issue','receive','pay') NOT NULL, metal ENUM('gold','silver') NULL, item VARCHAR(120) DEFAULT '',
  gross_mg INT NOT NULL DEFAULT 0, purity_bp INT NOT NULL DEFAULT 0, fine_mg INT NOT NULL DEFAULT 0, wastage_mg INT NOT NULL DEFAULT 0,
  labour BIGINT NOT NULL DEFAULT 0, amount BIGINT NOT NULL DEFAULT 0, mode VARCHAR(12) DEFAULT '', payment_id INT NULL,
  note VARCHAR(255) DEFAULT '', cancelled TINYINT NOT NULL DEFAULT 0, user_id INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX (karigar_id)
);

-- Advance (jama) from a customer, optionally with the gold / silver rate fixed for some grams (rate booking).
-- The money is a payment (payment_id) + a party khata credit; bills use it through advance_uses.
CREATE TABLE IF NOT EXISTS advances (
  id INT AUTO_INCREMENT PRIMARY KEY, number VARCHAR(30) NOT NULL UNIQUE, date DATE NOT NULL, party_id INT NOT NULL,
  amount BIGINT NOT NULL, mode VARCHAR(12) NOT NULL, payment_id INT NULL,
  metal ENUM('gold','silver') NULL, purity VARCHAR(6) NULL, rate BIGINT NULL, weight_mg INT NOT NULL DEFAULT 0, valid_till DATE NULL,
  refunded BIGINT NOT NULL DEFAULT 0, refund_mode VARCHAR(12) DEFAULT '', refund_payment_id INT NULL, refund_date DATE NULL,
  note VARCHAR(255) DEFAULT '', user_id INT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  edited_at DATETIME NULL, edited_by INT NULL, INDEX (party_id)
);
-- Money (and rate-fixed grams) of an advance used in a bill. Written and removed together with the bill's own entries.
CREATE TABLE IF NOT EXISTS advance_uses (
  id INT AUTO_INCREMENT PRIMARY KEY, advance_id INT NOT NULL, invoice_id INT NOT NULL, date DATE NOT NULL,
  amount BIGINT NOT NULL DEFAULT 0, fixed_mg INT NOT NULL DEFAULT 0, cancelled TINYINT NOT NULL DEFAULT 0,
  INDEX (advance_id), INDEX (invoice_id)
);
