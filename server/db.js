import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataDir = path.resolve(__dirname, '..', 'data');
const storeFilePath = path.resolve(dataDir, 'store.json');

const MAX_STORED_ORDERS = 500;
const MAX_STORED_REVIEWS = 500;

function toMysqlDateTime(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().slice(0, 19).replace('T', ' ');
  }
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function fromMysqlDateTime(val) {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  const s = String(val);
  if (s.includes('T')) return s;
  return new Date(`${s.replace(' ', 'T')}Z`).toISOString();
}

function createEmptyJsonStore() {
  return {
    customers: [],
    addresses: [],
    orders: [],
    reviews: [],
    sessions: [],
    passwordResets: [],
    adminAccount: null,
    settings: {},
    orderShippingDetails: {},
  };
}

function readJsonStore() {
  try {
    if (!storeFilePath.startsWith(dataDir + path.sep)) {
      return createEmptyJsonStore();
    }
    if (!fs.existsSync(storeFilePath)) {
      return createEmptyJsonStore();
    }
    const raw = fs.readFileSync(storeFilePath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      customers: Array.isArray(parsed?.customers) ? parsed.customers : [],
      addresses: Array.isArray(parsed?.addresses) ? parsed.addresses : [],
      orders: Array.isArray(parsed?.orders) ? parsed.orders : [],
      reviews: Array.isArray(parsed?.reviews) ? parsed.reviews : [],
      sessions: Array.isArray(parsed?.sessions) ? parsed.sessions : [],
      passwordResets: Array.isArray(parsed?.passwordResets)
        ? parsed.passwordResets
        : [],
      adminAccount: parsed?.adminAccount ?? null,
      settings:
        parsed?.settings && typeof parsed.settings === 'object'
          ? parsed.settings
          : {},
      orderShippingDetails:
        parsed?.orderShippingDetails &&
        typeof parsed.orderShippingDetails === 'object'
          ? parsed.orderShippingDetails
          : {},
    };
  } catch (err) {
    console.error('Failed to read store.json:', err?.message || err);
    return createEmptyJsonStore();
  }
}

function writeJsonStore(data) {
  if (!storeFilePath.startsWith(dataDir + path.sep)) {
    throw new Error('Invalid store file path');
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const tmpPath = `${storeFilePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, storeFilePath);
}

function getMysqlConfig() {
  const url = String(
    process.env.DATABASE_URL || process.env.MYSQL_URL || ''
  ).trim();
  if (url && /^mysqls?:\/\//i.test(url)) {
    return { uri: url };
  }

  const host = String(process.env.MYSQL_HOST || process.env.DB_HOST || '').trim();
  const user = String(process.env.MYSQL_USER || process.env.DB_USER || '').trim();
  const password = String(
    process.env.MYSQL_PASSWORD ?? process.env.DB_PASSWORD ?? ''
  );
  const database = String(
    process.env.MYSQL_DATABASE || process.env.DB_NAME || ''
  ).trim();
  const port = Number(process.env.MYSQL_PORT || process.env.DB_PORT || 3306);

  if (!host || !user || !database) {
    return null;
  }

  const sslEnabled =
    String(process.env.MYSQL_SSL || '').trim().toLowerCase() === 'true';

  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 3306,
    user,
    password,
    database,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    ...(sslEnabled ? { ssl: { rejectUnauthorized: true } } : {}),
  };
}

let pool = null;
let mode = 'json'; // 'mysql' | 'json'

const MIGRATION_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS customers (
    id VARCHAR(40) NOT NULL PRIMARY KEY,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(160) NOT NULL,
    phone VARCHAR(30) NOT NULL,
    cpf VARCHAR(14) NULL,
    password_hash VARCHAR(255) NOT NULL,
    lgpd_consent_at DATETIME NOT NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    deleted_at DATETIME NULL,
    UNIQUE KEY uniq_customers_email (email),
    KEY idx_customers_name (full_name),
    KEY idx_customers_phone (phone)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS customer_addresses (
    id VARCHAR(40) NOT NULL PRIMARY KEY,
    customer_id VARCHAR(40) NOT NULL,
    label VARCHAR(50) NOT NULL DEFAULT 'Principal',
    cep VARCHAR(9) NOT NULL,
    street VARCHAR(140) NOT NULL,
    number VARCHAR(20) NOT NULL,
    complement VARCHAR(80) NULL,
    district VARCHAR(80) NOT NULL,
    city VARCHAR(80) NOT NULL,
    state VARCHAR(2) NOT NULL,
    is_default TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    KEY idx_addresses_customer (customer_id),
    CONSTRAINT fk_addresses_customer
      FOREIGN KEY (customer_id) REFERENCES customers(id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS orders (
    code VARCHAR(16) NOT NULL PRIMARY KEY,
    customer_id VARCHAR(40) NULL,
    first_name VARCHAR(40) NOT NULL,
    city VARCHAR(80) NOT NULL,
    items_json JSON NOT NULL,
    total DECIMAL(10, 2) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'awaiting_payment',
    delivery_status VARCHAR(24) NOT NULL DEFAULT 'pending',
    created_at DATETIME NOT NULL,
    received_at DATETIME NULL,
    KEY idx_orders_customer (customer_id),
    KEY idx_orders_created (created_at),
    CONSTRAINT fk_orders_customer
      FOREIGN KEY (customer_id) REFERENCES customers(id)
      ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS reviews (
    id VARCHAR(48) NOT NULL PRIMARY KEY,
    order_code VARCHAR(16) NOT NULL,
    product_id VARCHAR(20) NOT NULL,
    product_name VARCHAR(80) NOT NULL,
    rating TINYINT NOT NULL,
    author_name VARCHAR(60) NOT NULL,
    city VARCHAR(60) NULL,
    comment TEXT NOT NULL,
    created_at DATETIME NOT NULL,
    UNIQUE KEY uniq_review_order_product (order_code, product_id),
    KEY idx_reviews_product (product_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash CHAR(64) NOT NULL PRIMARY KEY,
    role ENUM('customer', 'admin') NOT NULL,
    user_id VARCHAR(40) NULL,
    email VARCHAR(160) NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at DATETIME NOT NULL,
    KEY idx_sessions_user (user_id),
    KEY idx_sessions_expires (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS password_resets (
    token_hash CHAR(64) NOT NULL PRIMARY KEY,
    customer_id VARCHAR(40) NOT NULL,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    created_at DATETIME NOT NULL,
    KEY idx_resets_customer (customer_id),
    CONSTRAINT fk_resets_customer
      FOREIGN KEY (customer_id) REFERENCES customers(id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS admin_accounts (
    id VARCHAR(32) NOT NULL PRIMARY KEY,
    email VARCHAR(160) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    created_at DATETIME NOT NULL,
    UNIQUE KEY uniq_admin_email (email)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS store_settings (
    setting_key VARCHAR(64) NOT NULL PRIMARY KEY,
    value_json JSON NOT NULL,
    updated_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS order_shipping_details (
    order_code VARCHAR(16) NOT NULL PRIMARY KEY,
    recipient_json JSON NOT NULL,
    updated_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

export async function initDatabase({ requireMysql = false } = {}) {
  const cfg = getMysqlConfig();
  if (!cfg) {
    mode = 'json';
    console.log(
      'Database: MySQL env vars not configured — using local JSON fallback (data/store.json) for preview.'
    );
    return { mode };
  }

  try {
    pool = cfg.uri ? mysql.createPool(cfg.uri) : mysql.createPool(cfg);
    await pool.query('SELECT 1');
    for (const stmt of MIGRATION_STATEMENTS) {
      await pool.query(stmt);
    }
    mode = 'mysql';
    console.log('Database: connected to MySQL and schema verified.');
  } catch (err) {
    pool = null;
    if (requireMysql) {
      console.error(
        'Database: FATAL — MySQL is configured for production but unreachable:',
        err?.message || err
      );
      throw err;
    }
    mode = 'json';
    console.error(
      'Database: failed to connect to MySQL:',
      err?.message || err
    );
    console.warn(
      'Database: falling back to local JSON store (data/store.json) in non-production mode.'
    );
  }
  return { mode };
}

export function getDatabaseMode() {
  return mode;
}

function mapCustomerRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    cpf: row.cpf || null,
    passwordHash: row.password_hash,
    lgpdConsentAt: fromMysqlDateTime(row.lgpd_consent_at),
    createdAt: fromMysqlDateTime(row.created_at),
    updatedAt: fromMysqlDateTime(row.updated_at),
    deletedAt: fromMysqlDateTime(row.deleted_at),
  };
}

function mapAddressRow(row) {
  return {
    id: row.id,
    customerId: row.customer_id,
    label: row.label,
    cep: row.cep,
    street: row.street,
    number: row.number,
    complement: row.complement || '',
    district: row.district,
    city: row.city,
    state: row.state,
    isDefault: Boolean(row.is_default),
    createdAt: fromMysqlDateTime(row.created_at),
  };
}

function mapOrderRow(row) {
  let items = [];
  if (Array.isArray(row.items_json)) items = row.items_json;
  else if (typeof row.items_json === 'string') {
    try {
      const parsed = JSON.parse(row.items_json);
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      items = [];
    }
  }
  return {
    code: row.code,
    customerId: row.customer_id || null,
    firstName: row.first_name,
    city: row.city,
    items,
    total: Number(row.total),
    status: row.status || 'awaiting_payment',
    deliveryStatus: row.delivery_status || 'pending',
    createdAt: fromMysqlDateTime(row.created_at),
    receivedAt: fromMysqlDateTime(row.received_at),
  };
}

function mapReviewRow(row) {
  return {
    id: row.id,
    orderCode: row.order_code,
    productId: row.product_id,
    productName: row.product_name,
    rating: Number(row.rating),
    authorName: row.author_name,
    city: row.city || '',
    comment: row.comment,
    createdAt: fromMysqlDateTime(row.created_at),
    verified: true,
  };
}

export const db = {
  // ---------------- Admin Account ----------------
  async getAdminAccount() {
    if (mode === 'mysql' && pool) {
      const [rows] = await pool.execute(
        'SELECT id, email, password_hash, created_at FROM admin_accounts LIMIT 1'
      );
      const row = rows[0];
      if (!row) return null;
      return {
        id: row.id,
        email: row.email,
        passwordHash: row.password_hash,
        createdAt: fromMysqlDateTime(row.created_at),
      };
    }
    const store = readJsonStore();
    return store.adminAccount || null;
  },

  async claimAdminAccount({ id, email, passwordHash }) {
    const now = new Date().toISOString();
    if (mode === 'mysql' && pool) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [existing] = await conn.execute(
          'SELECT id FROM admin_accounts LIMIT 1 FOR UPDATE'
        );
        if (existing.length > 0) {
          await conn.rollback();
          return false;
        }
        await conn.execute(
          'INSERT INTO admin_accounts (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)',
          [id, email, passwordHash, toMysqlDateTime(now)]
        );
        await conn.commit();
        return true;
      } catch (err) {
        await conn.rollback();
        if (err?.code === 'ER_DUP_ENTRY') return false;
        throw err;
      } finally {
        conn.release();
      }
    }
    const store = readJsonStore();
    if (store.adminAccount) return false;
    store.adminAccount = { id, email, passwordHash, createdAt: now };
    writeJsonStore(store);
    return true;
  },

  // ---------------- Customers ----------------
  async findCustomerByEmail(email) {
    if (mode === 'mysql' && pool) {
      const [rows] = await pool.execute(
        'SELECT * FROM customers WHERE email = ? AND deleted_at IS NULL LIMIT 1',
        [email]
      );
      return mapCustomerRow(rows[0]);
    }
    const store = readJsonStore();
    return (
      store.customers.find((c) => c.email === email && !c.deletedAt) || null
    );
  },

  async findCustomerById(id) {
    if (mode === 'mysql' && pool) {
      const [rows] = await pool.execute(
        'SELECT * FROM customers WHERE id = ? AND deleted_at IS NULL LIMIT 1',
        [id]
      );
      return mapCustomerRow(rows[0]);
    }
    const store = readJsonStore();
    return store.customers.find((c) => c.id === id && !c.deletedAt) || null;
  },

  async createCustomer(customer, initialAddress) {
    const now = new Date().toISOString();
    if (mode === 'mysql' && pool) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.execute(
          `INSERT INTO customers
            (id, full_name, email, phone, cpf, password_hash, lgpd_consent_at, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
          [
            customer.id,
            customer.fullName,
            customer.email,
            customer.phone,
            customer.cpf || null,
            customer.passwordHash,
            toMysqlDateTime(now),
            toMysqlDateTime(now),
            toMysqlDateTime(now),
          ]
        );
        if (initialAddress) {
          await conn.execute(
            `INSERT INTO customer_addresses
              (id, customer_id, label, cep, street, number, complement, district, city, state, is_default, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
            [
              initialAddress.id,
              customer.id,
              initialAddress.label || 'Principal',
              initialAddress.cep,
              initialAddress.street,
              initialAddress.number,
              initialAddress.complement || '',
              initialAddress.district,
              initialAddress.city,
              initialAddress.state,
              toMysqlDateTime(now),
            ]
          );
        }
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
      return {
        ...customer,
        lgpdConsentAt: now,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
    }

    const store = readJsonStore();
    if (store.customers.some((c) => c.email === customer.email && !c.deletedAt)) {
      const dupErr = new Error('Duplicate email');
      dupErr.code = 'ER_DUP_ENTRY';
      throw dupErr;
    }
    const created = {
      ...customer,
      cpf: customer.cpf || null,
      lgpdConsentAt: now,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    store.customers.unshift(created);
    if (initialAddress) {
      store.addresses.push({
        ...initialAddress,
        customerId: customer.id,
        label: initialAddress.label || 'Principal',
        complement: initialAddress.complement || '',
        isDefault: true,
        createdAt: now,
      });
    }
    writeJsonStore(store);
    return created;
  },

  async updateCustomer(id, patch) {
    const now = new Date().toISOString();
    if (mode === 'mysql' && pool) {
      const fields = [];
      const values = [];
      if (patch.fullName !== undefined) {
        fields.push('full_name = ?');
        values.push(patch.fullName);
      }
      if (patch.email !== undefined) {
        fields.push('email = ?');
        values.push(patch.email);
      }
      if (patch.phone !== undefined) {
        fields.push('phone = ?');
        values.push(patch.phone);
      }
      if (patch.cpf !== undefined) {
        fields.push('cpf = ?');
        values.push(patch.cpf || null);
      }
      if (patch.passwordHash !== undefined) {
        fields.push('password_hash = ?');
        values.push(patch.passwordHash);
      }
      fields.push('updated_at = ?');
      values.push(toMysqlDateTime(now));
      values.push(id);
      await pool.execute(
        `UPDATE customers SET ${fields.join(', ')} WHERE id = ? AND deleted_at IS NULL`,
        values
      );
      return db.findCustomerById(id);
    }

    const store = readJsonStore();
    const c = store.customers.find((x) => x.id === id && !x.deletedAt);
    if (!c) return null;
    if (patch.email && store.customers.some((x) => x.id !== id && x.email === patch.email && !x.deletedAt)) {
      const dupErr = new Error('Duplicate email');
      dupErr.code = 'ER_DUP_ENTRY';
      throw dupErr;
    }
    if (patch.fullName !== undefined) c.fullName = patch.fullName;
    if (patch.email !== undefined) c.email = patch.email;
    if (patch.phone !== undefined) c.phone = patch.phone;
    if (patch.cpf !== undefined) c.cpf = patch.cpf || null;
    if (patch.passwordHash !== undefined) c.passwordHash = patch.passwordHash;
    c.updatedAt = now;
    writeJsonStore(store);
    return c;
  },

  async anonymizeCustomer(id) {
    const now = new Date().toISOString();
    const anonEmail = `deleted_${id}@anon.invalid`;
    if (mode === 'mysql' && pool) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.execute(
          `UPDATE customers
           SET full_name = 'Conta encerrada', email = ?, phone = '', cpf = NULL,
               password_hash = 'disabled', updated_at = ?, deleted_at = ?
           WHERE id = ?`,
          [anonEmail, toMysqlDateTime(now), toMysqlDateTime(now), id]
        );
        await conn.execute(
          'DELETE FROM customer_addresses WHERE customer_id = ?',
          [id]
        );
        await conn.execute(
          'DELETE FROM auth_sessions WHERE user_id = ? AND role = ?',
          [id, 'customer']
        );
        await conn.execute(
          'DELETE FROM password_resets WHERE customer_id = ?',
          [id]
        );
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
      return true;
    }

    const store = readJsonStore();
    const c = store.customers.find((x) => x.id === id);
    if (!c) return false;
    c.fullName = 'Conta encerrada';
    c.email = anonEmail;
    c.phone = '';
    c.cpf = null;
    c.passwordHash = 'disabled';
    c.updatedAt = now;
    c.deletedAt = now;
    store.addresses = store.addresses.filter((a) => a.customerId !== id);
    store.sessions = store.sessions.filter(
      (s) => !(s.userId === id && s.role === 'customer')
    );
    store.passwordResets = store.passwordResets.filter(
      (r) => r.customerId !== id
    );
    writeJsonStore(store);
    return true;
  },

  async listCustomers(search = '') {
    const term = String(search || '').trim();
    if (mode === 'mysql' && pool) {
      if (term) {
        const like = `%${term}%`;
        const [rows] = await pool.execute(
          `SELECT * FROM customers c
           WHERE c.deleted_at IS NULL
             AND (
               c.full_name LIKE ?
               OR c.email LIKE ?
               OR c.phone LIKE ?
               OR IFNULL(c.cpf, '') LIKE ?
               OR EXISTS (
                 SELECT 1 FROM customer_addresses a
                 WHERE a.customer_id = c.id
                   AND (a.city LIKE ? OR a.state LIKE ? OR a.cep LIKE ?)
               )
             )
           ORDER BY c.created_at DESC
           LIMIT 500`,
          [like, like, like, like, like, like, like]
        );
        return rows.map(mapCustomerRow);
      }
      const [rows] = await pool.execute(
        'SELECT * FROM customers WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 500'
      );
      return rows.map(mapCustomerRow);
    }

    const store = readJsonStore();
    const q = term.toLowerCase();
    return store.customers
      .filter((c) => !c.deletedAt)
      .filter((c) => {
        if (!q) return true;
        if (
          c.fullName.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          String(c.cpf || '').toLowerCase().includes(q)
        ) {
          return true;
        }
        return store.addresses.some(
          (a) =>
            a.customerId === c.id &&
            (String(a.city || '').toLowerCase().includes(q) ||
              String(a.state || '').toLowerCase().includes(q) ||
              String(a.cep || '').toLowerCase().includes(q))
        );
      })
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 500);
  },

  // ---------------- Addresses ----------------
  async listAddresses(customerId) {
    if (mode === 'mysql' && pool) {
      const [rows] = await pool.execute(
        'SELECT * FROM customer_addresses WHERE customer_id = ? ORDER BY is_default DESC, created_at DESC',
        [customerId]
      );
      return rows.map(mapAddressRow);
    }
    const store = readJsonStore();
    return store.addresses
      .filter((a) => a.customerId === customerId)
      .sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
  },

  async listAddressesByCustomerIds(customerIds) {
    const ids = Array.from(new Set((customerIds || []).filter(Boolean)));
    const map = new Map();
    if (ids.length === 0) return map;
    if (mode === 'mysql' && pool) {
      const placeholders = ids.map(() => '?').join(', ');
      const [rows] = await pool.execute(
        `SELECT * FROM customer_addresses
         WHERE customer_id IN (${placeholders})
         ORDER BY is_default DESC, created_at DESC`,
        ids
      );
      for (const row of rows) {
        const mapped = mapAddressRow(row);
        const list = map.get(mapped.customerId) || [];
        list.push(mapped);
        map.set(mapped.customerId, list);
      }
      return map;
    }
    const idSet = new Set(ids);
    const store = readJsonStore();
    for (const addr of store.addresses) {
      if (!idSet.has(addr.customerId)) continue;
      const list = map.get(addr.customerId) || [];
      list.push(addr);
      map.set(addr.customerId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
    }
    return map;
  },

  async createAddress(address) {
    const now = new Date().toISOString();
    if (mode === 'mysql' && pool) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        if (address.isDefault) {
          await conn.execute(
            'UPDATE customer_addresses SET is_default = 0 WHERE customer_id = ?',
            [address.customerId]
          );
        }
        await conn.execute(
          `INSERT INTO customer_addresses
            (id, customer_id, label, cep, street, number, complement, district, city, state, is_default, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            address.id,
            address.customerId,
            address.label,
            address.cep,
            address.street,
            address.number,
            address.complement || '',
            address.district,
            address.city,
            address.state,
            address.isDefault ? 1 : 0,
            toMysqlDateTime(now),
          ]
        );
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
      return { ...address, createdAt: now };
    }

    const store = readJsonStore();
    if (address.isDefault) {
      for (const a of store.addresses) {
        if (a.customerId === address.customerId) a.isDefault = false;
      }
    }
    const created = {
      ...address,
      complement: address.complement || '',
      createdAt: now,
    };
    store.addresses.push(created);
    writeJsonStore(store);
    return created;
  },

  async updateAddress(customerId, addressId, patch) {
    if (mode === 'mysql' && pool) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [found] = await conn.execute(
          'SELECT id FROM customer_addresses WHERE id = ? AND customer_id = ? LIMIT 1',
          [addressId, customerId]
        );
        if (found.length === 0) {
          await conn.rollback();
          return null;
        }
        if (patch.isDefault) {
          await conn.execute(
            'UPDATE customer_addresses SET is_default = 0 WHERE customer_id = ?',
            [customerId]
          );
        }
        await conn.execute(
          `UPDATE customer_addresses
           SET label = ?, cep = ?, street = ?, number = ?, complement = ?, district = ?, city = ?, state = ?, is_default = ?
           WHERE id = ? AND customer_id = ?`,
          [
            patch.label,
            patch.cep,
            patch.street,
            patch.number,
            patch.complement || '',
            patch.district,
            patch.city,
            patch.state,
            patch.isDefault ? 1 : 0,
            addressId,
            customerId,
          ]
        );
        await conn.commit();
        const [rows] = await pool.execute(
          'SELECT * FROM customer_addresses WHERE id = ? LIMIT 1',
          [addressId]
        );
        return rows[0] ? mapAddressRow(rows[0]) : null;
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
    }

    const store = readJsonStore();
    const addr = store.addresses.find(
      (a) => a.id === addressId && a.customerId === customerId
    );
    if (!addr) return null;
    if (patch.isDefault) {
      for (const a of store.addresses) {
        if (a.customerId === customerId) a.isDefault = false;
      }
    }
    addr.label = patch.label;
    addr.cep = patch.cep;
    addr.street = patch.street;
    addr.number = patch.number;
    addr.complement = patch.complement || '';
    addr.district = patch.district;
    addr.city = patch.city;
    addr.state = patch.state;
    addr.isDefault = Boolean(patch.isDefault);
    writeJsonStore(store);
    return addr;
  },

  async deleteAddress(customerId, addressId) {
    if (mode === 'mysql' && pool) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [found] = await conn.execute(
          'SELECT is_default FROM customer_addresses WHERE id = ? AND customer_id = ? LIMIT 1',
          [addressId, customerId]
        );
        if (found.length === 0) {
          await conn.rollback();
          return false;
        }
        const wasDefault = Boolean(found[0].is_default);
        await conn.execute(
          'DELETE FROM customer_addresses WHERE id = ? AND customer_id = ?',
          [addressId, customerId]
        );
        if (wasDefault) {
          const [remaining] = await conn.execute(
            'SELECT id FROM customer_addresses WHERE customer_id = ? ORDER BY created_at DESC LIMIT 1',
            [customerId]
          );
          if (remaining.length > 0) {
            await conn.execute(
              'UPDATE customer_addresses SET is_default = 1 WHERE id = ? AND customer_id = ?',
              [remaining[0].id, customerId]
            );
          }
        }
        await conn.commit();
        return true;
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
    }
    const store = readJsonStore();
    const target = store.addresses.find(
      (a) => a.id === addressId && a.customerId === customerId
    );
    if (!target) return false;
    const wasDefault = Boolean(target.isDefault);
    store.addresses = store.addresses.filter(
      (a) => !(a.id === addressId && a.customerId === customerId)
    );
    if (wasDefault) {
      const next = store.addresses.find((a) => a.customerId === customerId);
      if (next) next.isDefault = true;
    }
    writeJsonStore(store);
    return true;
  },

  // ---------------- Sessions ----------------
  async createSession({ tokenHash, role, userId, email, expiresAt }) {
    const now = new Date().toISOString();
    if (mode === 'mysql' && pool) {
      await pool.execute(
        'DELETE FROM auth_sessions WHERE expires_at <= ?',
        [toMysqlDateTime(now)]
      );
      await pool.execute(
        `INSERT INTO auth_sessions (token_hash, role, user_id, email, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          tokenHash,
          role,
          userId || null,
          email,
          toMysqlDateTime(expiresAt),
          toMysqlDateTime(now),
        ]
      );
      return;
    }
    const store = readJsonStore();
    store.sessions = store.sessions.filter(
      (s) => new Date(s.expiresAt).getTime() > Date.now()
    );
    store.sessions.push({
      tokenHash,
      role,
      userId: userId || null,
      email,
      expiresAt,
      createdAt: now,
    });
    if (store.sessions.length > 500) {
      store.sessions = store.sessions.slice(-500);
    }
    writeJsonStore(store);
  },

  async findSession(tokenHash) {
    const nowMs = Date.now();
    if (mode === 'mysql' && pool) {
      const [rows] = await pool.execute(
        'SELECT token_hash, role, user_id, email, expires_at FROM auth_sessions WHERE token_hash = ? LIMIT 1',
        [tokenHash]
      );
      const row = rows[0];
      if (!row) return null;
      const expiresAt = fromMysqlDateTime(row.expires_at);
      if (new Date(expiresAt).getTime() <= nowMs) {
        await pool.execute('DELETE FROM auth_sessions WHERE token_hash = ?', [
          tokenHash,
        ]);
        return null;
      }
      return {
        tokenHash: row.token_hash,
        role: row.role,
        userId: row.user_id || null,
        email: row.email,
        expiresAt,
      };
    }

    const store = readJsonStore();
    const s = store.sessions.find((x) => x.tokenHash === tokenHash);
    if (!s) return null;
    if (new Date(s.expiresAt).getTime() <= nowMs) {
      store.sessions = store.sessions.filter((x) => x.tokenHash !== tokenHash);
      writeJsonStore(store);
      return null;
    }
    return s;
  },

  async deleteSession(tokenHash) {
    if (!tokenHash) return;
    if (mode === 'mysql' && pool) {
      await pool.execute('DELETE FROM auth_sessions WHERE token_hash = ?', [
        tokenHash,
      ]);
      return;
    }
    const store = readJsonStore();
    store.sessions = store.sessions.filter((x) => x.tokenHash !== tokenHash);
    writeJsonStore(store);
  },

  async deleteCustomerSessions(customerId) {
    if (mode === 'mysql' && pool) {
      await pool.execute(
        'DELETE FROM auth_sessions WHERE user_id = ? AND role = ?',
        [customerId, 'customer']
      );
      return;
    }
    const store = readJsonStore();
    store.sessions = store.sessions.filter(
      (x) => !(x.userId === customerId && x.role === 'customer')
    );
    writeJsonStore(store);
  },

  // ---------------- Password Resets ----------------
  async createPasswordReset({ tokenHash, customerId, expiresAt }) {
    const now = new Date().toISOString();
    const nowMysql = toMysqlDateTime(now);
    if (mode === 'mysql' && pool) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        // Invalidate any previous unused reset tokens for this customer
        await conn.execute(
          'UPDATE password_resets SET used_at = ? WHERE customer_id = ? AND used_at IS NULL',
          [nowMysql, customerId]
        );
        await conn.execute(
          `INSERT INTO password_resets (token_hash, customer_id, expires_at, used_at, created_at)
           VALUES (?, ?, ?, NULL, ?)`,
          [tokenHash, customerId, toMysqlDateTime(expiresAt), nowMysql]
        );
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
      return;
    }
    const store = readJsonStore();
    store.passwordResets = store.passwordResets.filter(
      (r) =>
        r.customerId !== customerId &&
        new Date(r.expiresAt).getTime() > Date.now() &&
        !r.usedAt
    );
    store.passwordResets.push({
      tokenHash,
      customerId,
      expiresAt,
      usedAt: null,
      createdAt: now,
    });
    writeJsonStore(store);
  },

  async consumePasswordReset(tokenHash) {
    const now = new Date().toISOString();
    const nowMysql = toMysqlDateTime(now);
    if (mode === 'mysql' && pool) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [rows] = await conn.execute(
          `SELECT token_hash, customer_id
           FROM password_resets
           WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
           LIMIT 1 FOR UPDATE`,
          [tokenHash, nowMysql]
        );
        if (rows.length === 0) {
          await conn.rollback();
          return null;
        }
        const [updateRes] = await conn.execute(
          `UPDATE password_resets
           SET used_at = ?
           WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
          [nowMysql, tokenHash, nowMysql]
        );
        if (updateRes.affectedRows !== 1) {
          await conn.rollback();
          return null;
        }
        await conn.commit();
        return { customerId: rows[0].customer_id };
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
    }

    const store = readJsonStore();
    const rec = store.passwordResets.find((r) => r.tokenHash === tokenHash);
    if (!rec || rec.usedAt) return null;
    if (new Date(rec.expiresAt).getTime() <= Date.now()) return null;
    rec.usedAt = now;
    writeJsonStore(store);
    return { customerId: rec.customerId };
  },

  // ---------------- Orders ----------------
  async createOrder(order) {
    const now = order.createdAt || new Date().toISOString();
    if (mode === 'mysql' && pool) {
      await pool.execute(
        `INSERT INTO orders
          (code, customer_id, first_name, city, items_json, total, status, delivery_status, created_at, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          order.code,
          order.customerId || null,
          order.firstName,
          order.city,
          JSON.stringify(order.items),
          order.total,
          order.status || 'awaiting_payment',
          order.deliveryStatus || 'pending',
          toMysqlDateTime(now),
        ]
      );
      return { ...order, status: order.status || 'awaiting_payment', createdAt: now };
    }

    const store = readJsonStore();
    if (store.orders.some((o) => o.code === order.code)) {
      const dupErr = new Error('Duplicate order code');
      dupErr.code = 'ER_DUP_ENTRY';
      throw dupErr;
    }
    const created = {
      ...order,
      customerId: order.customerId || null,
      status: order.status || 'awaiting_payment',
      deliveryStatus: order.deliveryStatus || 'pending',
      createdAt: now,
      receivedAt: null,
    };
    store.orders.unshift(created);
    if (store.orders.length > MAX_STORED_ORDERS) {
      store.orders = store.orders.slice(0, MAX_STORED_ORDERS);
    }
    writeJsonStore(store);
    return created;
  },

  async findOrderByCode(code) {
    if (mode === 'mysql' && pool) {
      const [rows] = await pool.execute(
        'SELECT * FROM orders WHERE code = ? LIMIT 1',
        [code]
      );
      return rows[0] ? mapOrderRow(rows[0]) : null;
    }
    const store = readJsonStore();
    const o = store.orders.find((x) => x.code === code);
    return o ? { ...o, status: o.status || 'awaiting_payment' } : null;
  },

  async listOrdersByCustomer(customerId) {
    if (mode === 'mysql' && pool) {
      const [rows] = await pool.execute(
        'SELECT * FROM orders WHERE customer_id = ? ORDER BY created_at DESC LIMIT 200',
        [customerId]
      );
      return rows.map(mapOrderRow);
    }
    const store = readJsonStore();
    return store.orders
      .filter((o) => o.customerId === customerId)
      .map((o) => ({ ...o, status: o.status || 'awaiting_payment' }))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  },

  async listAllOrders() {
    if (mode === 'mysql' && pool) {
      const [rows] = await pool.execute(
        'SELECT * FROM orders ORDER BY created_at DESC LIMIT 500'
      );
      return rows.map(mapOrderRow);
    }
    const store = readJsonStore();
    return store.orders
      .map((o) => ({ ...o, status: o.status || 'awaiting_payment' }))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  },

  async getOrderStatsByCustomer() {
    const statsMap = new Map();
    if (mode === 'mysql' && pool) {
      const [rows] = await pool.execute(
        `SELECT customer_id, COUNT(*) AS order_count, COALESCE(SUM(total), 0) AS total_spent
         FROM orders
         WHERE customer_id IS NOT NULL
         GROUP BY customer_id`
      );
      for (const row of rows) {
        statsMap.set(row.customer_id, {
          count: Number(row.order_count) || 0,
          totalSpent: Number(row.total_spent) || 0,
        });
      }
      return statsMap;
    }
    const store = readJsonStore();
    for (const ord of store.orders) {
      if (!ord.customerId) continue;
      const entry = statsMap.get(ord.customerId) || { count: 0, totalSpent: 0 };
      entry.count += 1;
      entry.totalSpent += Number(ord.total) || 0;
      statsMap.set(ord.customerId, entry);
    }
    return statsMap;
  },

  async confirmOrderDelivery(code) {
    const now = new Date().toISOString();
    if (mode === 'mysql' && pool) {
      const existing = await db.findOrderByCode(code);
      if (!existing) return null;
      if (existing.deliveryStatus !== 'received') {
        await pool.execute(
          'UPDATE orders SET delivery_status = ?, status = ?, received_at = ? WHERE code = ?',
          ['received', 'delivered', toMysqlDateTime(now), code]
        );
        return {
          ...existing,
          deliveryStatus: 'received',
          status: 'delivered',
          receivedAt: now,
        };
      }
      return existing;
    }

    const store = readJsonStore();
    const order = store.orders.find((o) => o.code === code);
    if (!order) return null;
    if (order.deliveryStatus !== 'received') {
      order.deliveryStatus = 'received';
      order.status = 'delivered';
      order.receivedAt = now;
      writeJsonStore(store);
    }
    return { ...order, status: order.status || 'awaiting_payment' };
  },

  async updateOrderStatus(code, nextStatus) {
    const allowed = new Set(['awaiting_payment', 'paid', 'cancelled', 'delivered']);
    if (!allowed.has(nextStatus)) {
      throw new Error(`Invalid order status: ${nextStatus}`);
    }
    if (mode === 'mysql' && pool) {
      const existing = await db.findOrderByCode(code);
      if (!existing) return null;
      if (existing.status === nextStatus) return existing;
      // Never downgrade a delivered order back to paid/awaiting_payment
      if (existing.status === 'delivered' && nextStatus !== 'delivered') {
        return existing;
      }
      // Never downgrade a paid order back to awaiting_payment
      if (existing.status === 'paid' && nextStatus === 'awaiting_payment') {
        return existing;
      }
      await pool.execute('UPDATE orders SET status = ? WHERE code = ?', [
        nextStatus,
        code,
      ]);
      return { ...existing, status: nextStatus };
    }

    const store = readJsonStore();
    const order = store.orders.find((o) => o.code === code);
    if (!order) return null;
    const currentStatus = order.status || 'awaiting_payment';
    if (currentStatus === nextStatus) {
      return { ...order, status: currentStatus };
    }
    if (currentStatus === 'delivered' && nextStatus !== 'delivered') {
      return { ...order, status: currentStatus };
    }
    if (currentStatus === 'paid' && nextStatus === 'awaiting_payment') {
      return { ...order, status: currentStatus };
    }
    order.status = nextStatus;
    writeJsonStore(store);
    return { ...order, status: order.status };
  },

  // ---------------- Reviews ----------------
  async listReviews(productFilter = '') {
    if (mode === 'mysql' && pool) {
      const hasFilter =
        productFilter === 'veludo' ||
        productFilter === 'madeira' ||
        productFilter === 'plastico' ||
        productFilter === 'infantil';
      const [allRows] = await pool.execute(
        'SELECT * FROM reviews ORDER BY created_at DESC LIMIT 500'
      );
      const all = allRows.map(mapReviewRow);
      return {
        all,
        filtered: hasFilter
          ? all.filter((r) => r.productId === productFilter)
          : all,
      };
    }

    const store = readJsonStore();
    const all = store.reviews
      .slice()
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const filtered =
      productFilter === 'veludo' ||
      productFilter === 'madeira' ||
      productFilter === 'plastico' ||
      productFilter === 'infantil'
        ? all.filter((r) => r.productId === productFilter)
        : all;
    return { all, filtered };
  },

  async listReviewsByOrderCode(orderCode) {
    if (mode === 'mysql' && pool) {
      const [rows] = await pool.execute(
        'SELECT product_id FROM reviews WHERE order_code = ?',
        [orderCode]
      );
      return rows.map((r) => r.product_id);
    }
    const store = readJsonStore();
    return Array.from(
      new Set(
        store.reviews
          .filter((r) => r.orderCode === orderCode)
          .map((r) => r.productId)
      )
    );
  },

  async createReview(review) {
    const now = review.createdAt || new Date().toISOString();
    if (mode === 'mysql' && pool) {
      await pool.execute(
        `INSERT INTO reviews
          (id, order_code, product_id, product_name, rating, author_name, city, comment, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          review.id,
          review.orderCode,
          review.productId,
          review.productName,
          review.rating,
          review.authorName,
          review.city || '',
          review.comment,
          toMysqlDateTime(now),
        ]
      );
      return { ...review, createdAt: now, verified: true };
    }

    const store = readJsonStore();
    if (
      store.reviews.some(
        (r) => r.orderCode === review.orderCode && r.productId === review.productId
      )
    ) {
      const dupErr = new Error('Duplicate review');
      dupErr.code = 'ER_DUP_ENTRY';
      throw dupErr;
    }
    const created = { ...review, createdAt: now, verified: true };
    store.reviews.unshift(created);
    if (store.reviews.length > MAX_STORED_REVIEWS) {
      store.reviews = store.reviews.slice(0, MAX_STORED_REVIEWS);
    }
    writeJsonStore(store);
    return created;
  },

  // ---------------- Store Settings (admin-only configuration) ----------------
  async getStoreSetting(key) {
    if (mode === 'mysql' && pool) {
      const [rows] = await pool.execute(
        'SELECT value_json FROM store_settings WHERE setting_key = ? LIMIT 1',
        [key]
      );
      if (!rows[0]) return null;
      const raw = rows[0].value_json;
      if (typeof raw === 'string') {
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      }
      return raw && typeof raw === 'object' ? raw : null;
    }
    const store = readJsonStore();
    const val = store.settings?.[key];
    return val && typeof val === 'object' ? val : null;
  },

  async setStoreSetting(key, value) {
    const now = new Date().toISOString();
    if (mode === 'mysql' && pool) {
      await pool.execute(
        `INSERT INTO store_settings (setting_key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE value_json = VALUES(value_json), updated_at = VALUES(updated_at)`,
        [key, JSON.stringify(value), toMysqlDateTime(now)]
      );
      return value;
    }
    const store = readJsonStore();
    store.settings = store.settings && typeof store.settings === 'object' ? store.settings : {};
    store.settings[key] = value;
    writeJsonStore(store);
    return value;
  },

  async deleteStoreSetting(key) {
    if (mode === 'mysql' && pool) {
      await pool.execute(
        'DELETE FROM store_settings WHERE setting_key = ?',
        [key]
      );
      return true;
    }
    const store = readJsonStore();
    if (store.settings && typeof store.settings === 'object' && key in store.settings) {
      delete store.settings[key];
      writeJsonStore(store);
    }
    return true;
  },

  // ---------------- Private Order Shipping Details (admin label generation) ----------------
  async saveOrderShippingDetails(orderCode, recipient) {
    const now = new Date().toISOString();
    if (mode === 'mysql' && pool) {
      await pool.execute(
        `INSERT INTO order_shipping_details (order_code, recipient_json, updated_at)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE recipient_json = VALUES(recipient_json), updated_at = VALUES(updated_at)`,
        [orderCode, JSON.stringify(recipient), toMysqlDateTime(now)]
      );
      return recipient;
    }
    const store = readJsonStore();
    store.orderShippingDetails =
      store.orderShippingDetails && typeof store.orderShippingDetails === 'object'
        ? store.orderShippingDetails
        : {};
    store.orderShippingDetails[orderCode] = recipient;
    writeJsonStore(store);
    return recipient;
  },

  async getOrderShippingDetails(orderCode) {
    if (mode === 'mysql' && pool) {
      const [rows] = await pool.execute(
        'SELECT recipient_json FROM order_shipping_details WHERE order_code = ? LIMIT 1',
        [orderCode]
      );
      if (!rows[0]) return null;
      const raw = rows[0].recipient_json;
      if (typeof raw === 'string') {
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      }
      return raw && typeof raw === 'object' ? raw : null;
    }
    const store = readJsonStore();
    const val = store.orderShippingDetails?.[orderCode];
    return val && typeof val === 'object' ? val : null;
  },

  async listOrderShippingDetailsByCodes(orderCodes) {
    const map = new Map();
    if (!Array.isArray(orderCodes) || orderCodes.length === 0) return map;
    const unique = Array.from(new Set(orderCodes.filter(Boolean)));
    if (unique.length === 0) return map;

    if (mode === 'mysql' && pool) {
      const placeholders = unique.map(() => '?').join(', ');
      const [rows] = await pool.execute(
        `SELECT order_code, recipient_json FROM order_shipping_details WHERE order_code IN (${placeholders})`,
        unique
      );
      for (const row of rows) {
        const raw = row.recipient_json;
        let parsed = null;
        if (typeof raw === 'string') {
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = null;
          }
        } else if (raw && typeof raw === 'object') {
          parsed = raw;
        }
        if (parsed) map.set(row.order_code, parsed);
      }
      return map;
    }

    const store = readJsonStore();
    for (const code of unique) {
      const val = store.orderShippingDetails?.[code];
      if (val && typeof val === 'object') map.set(code, val);
    }
    return map;
  },
};
