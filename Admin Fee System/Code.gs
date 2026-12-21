/**
 * CS-DASH-01 / TUITION FEE MANAGEMENT SYSTEM
 * ADMIN PORTAL - AUTHORIZED BACKEND (Deployment: Only myself)
 *
 * REQUIRED SCRIPT PROPERTIES:
 * - SPREADSHEET_ID : Private Google Sheets ID
 * - DRIVE_FOLDER_ID: Private Google Drive Folder ID for receipts
 * - ACCESS_PEPPER  : Long random string (minimum 32 characters) for access code hashing
 * - ADMIN_EMAILS   : Comma-separated list of admin email addresses (e.g. admin@domain.com)
 */

const SHEET_NAMES = {
  SETTINGS: 'SETTINGS',
  CLASSES: 'CLASSES',
  STUDENTS: 'STUDENTS',
  ENROLLMENTS: 'ENROLLMENTS',
  FEES: 'FEES',
  RECEIPTS: 'RECEIPTS',
  AUDIT_LOGS: 'AUDIT_LOGS'
};

/**
 * Admin Web App Entry Point
 */
function doGet(e) {
  assertAdminAuthorized_();
  return HtmlService.createHtmlOutputFromFile('Admin')
    .setTitle('Tuition Fee Admin — CS-DASH-01')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0');
}

/**
 * Server-side authorization for every google.script.run call
 */
function assertAdminAuthorized_() {
  const email = Session.getActiveUser().getEmail();
  if (!email) {
    throw new Error('Access denied: Invalid user session.');
  }
  const props = PropertiesService.getScriptProperties();
  const allowedRaw = props.getProperty('ADMIN_EMAILS') || '';
  if (allowedRaw.trim() !== '') {
    const allowedList = allowedRaw.split(',').map(s => s.trim().toLowerCase());
    if (!allowedList.includes(email.toLowerCase())) {
      throw new Error('Access denied: Your email address is not listed as an administrator.');
    }
  }
  return email;
}

function getDb_() {
  const ssId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!ssId) {
    throw new Error('Incomplete server configuration: SPREADSHEET_ID has not been set in Script Properties.');
  }
  return SpreadsheetApp.openById(ssId);
}

/**
 * One-time utility function to create the Google Sheets database structure
 */
function setupDatabaseSchema() {
  const adminEmail = assertAdminAuthorized_();
  const ss = getDb_();
  const schemas = {
    SETTINGS: ['setting_key', 'setting_value', 'updated_at'],
    CLASSES: ['class_id', 'class_name', 'subject', 'monthly_fee', 'schedule', 'status', 'created_at'],
    STUDENTS: ['student_id', 'nric', 'full_name', 'guardian_name', 'guardian_phone', 'access_code_hash', 'status', 'created_at'],
    ENROLLMENTS: ['enrollment_id', 'student_id', 'class_id', 'start_date', 'status', 'created_at'],
    FEES: ['fee_id', 'composite_key', 'student_id', 'class_id', 'billing_year', 'billing_month', 'charge_amount', 'verified_paid_amount', 'balance_amount', 'pending_receipt_count', 'status', 'updated_at'],
    RECEIPTS: ['receipt_id', 'fee_id', 'student_id', 'amount_claimed', 'payment_date', 'reference_no', 'drive_file_id', 'drive_file_url', 'mime_type', 'status', 'admin_note', 'submitted_at', 'verified_by', 'verified_at'],
    AUDIT_LOGS: ['log_id', 'timestamp', 'actor_type', 'actor_id', 'action', 'target_id', 'details']
  };

  Object.keys(schemas).forEach(name => {
    let sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
      sheet.getRange(1, 1, 1, schemas[name].length).setValues([schemas[name]]);
      sheet.setFrozenRows(1);
    }
  });

  // Default settings if the sheet is empty
  const settingsSheet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
  if (settingsSheet.getLastRow() <= 1) {
    const now = new Date().toISOString();
    settingsSheet.getRange(2, 1, 4, 3).setValues([
      ['TUITION_CENTER_NAME', 'Ceria Bestari Tuition Center', now],
      ['BANK_NAME', 'Please Update Bank Name', now],
      ['BANK_ACCOUNT_NO', 'Please Update Account Number', now],
      ['BANK_ACCOUNT_NAME', 'Please Update Account Holder Name', now]
    ]);
  }

  logAudit_(ss, 'ADMIN', adminEmail, 'SETUP_SCHEMA', 'SYSTEM', 'Database structure successfully verified/created.');
  return { success: true, message: 'Database structure successfully verified.' };
}

/**
 * Retrieve main Dashboard data, KPIs, Monthly Chart and Settings
 */
function adminGetBootstrapData(filters) {
  const adminEmail = assertAdminAuthorized_();
  const ss = getDb_();
  const now = new Date();
  const year = Number(filters && filters.year ? filters.year : now.getFullYear());
  const month = Number(filters && filters.month ? filters.month : (now.getMonth() + 1));
  const classFilter = filters && filters.classId ? String(filters.classId) : 'ALL';

  const classes = getSheetRecords_(ss, SHEET_NAMES.CLASSES);
  const students = getSheetRecords_(ss, SHEET_NAMES.STUDENTS);
  const fees = getSheetRecords_(ss, SHEET_NAMES.FEES);
  const receipts = getSheetRecords_(ss, SHEET_NAMES.RECEIPTS);
  const settingsRows = getSheetRecords_(ss, SHEET_NAMES.SETTINGS);

  const settings = {};
  settingsRows.forEach(r => { settings[r.setting_key] = r.setting_value; });

  const activeStudentsCount = students.filter(s => s.status === 'ACTIVE').length;

  // Filter fees for the selected month's KPIs
  const filteredFees = fees.filter(f => {
    const matchYear = Number(f.billing_year) === year;
    const matchMonth = Number(f.billing_month) === month;
    const matchClass = classFilter === 'ALL' || String(f.class_id) === classFilter;
    return matchYear && matchMonth && matchClass;
  });

  let totalCharge = 0;
  let totalVerified = 0;
  let totalArrears = 0;

  filteredFees.forEach(f => {
    const charge = Number(f.charge_amount) || 0;
    const paid = Number(f.verified_paid_amount) || 0;
    const bal = Math.max(0, charge - paid);
    totalCharge += charge;
    totalVerified += paid;
    totalArrears += bal;
  });

  // Count receipts pending verification
  const pendingReceipts = receipts.filter(r => r.status === 'PENDING');

  // Monthly Chart Aggregation (January - December for the selected year)
  const monthlyChart = Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    let mCharge = 0;
    let mPaid = 0;
    fees.forEach(f => {
      if (Number(f.billing_year) === year && Number(f.billing_month) === m) {
        if (classFilter === 'ALL' || String(f.class_id) === classFilter) {
          mCharge += Number(f.charge_amount) || 0;
          mPaid += Number(f.verified_paid_amount) || 0;
        }
      }
    });
    return { month: m, charge: mCharge, paid: mPaid };
  });

  return {
    adminEmail: adminEmail,
    settings: settings,
    classes: classes,
    kpis: {
      activeStudents: activeStudentsCount,
      monthlyCharge: totalCharge,
      verifiedCollection: totalVerified,
      outstandingArrears: totalArrears,
      pendingVerifications: pendingReceipts.length
    },
    monthlyChart: monthlyChart
  };
}

/**
 * Class CRUD Operations
 */
function adminSaveClass(payload) {
  const adminEmail = assertAdminAuthorized_();
  const ss = getDb_();
  const sheet = ss.getSheetByName(SHEET_NAMES.CLASSES);

  const className = String(payload.class_name || '').trim();
  const subject = String(payload.subject || '').trim();
  const monthlyFee = Number(payload.monthly_fee);
  const schedule = String(payload.schedule || '').trim();

  if (!className || !subject || isNaN(monthlyFee) || monthlyFee < 0) {
    throw new Error('Please enter a valid class name, subject, and monthly fee.');
  }

  const now = new Date().toISOString();
  if (payload.class_id) {
    // Update existing class
    const rowIdx = findRowIndexByCol_(sheet, 1, payload.class_id);
    if (rowIdx === -1) throw new Error('Class record not found.');
    sheet.getRange(rowIdx, 2, 1, 4).setValues([[className, subject, monthlyFee, schedule]]);
    logAudit_(ss, 'ADMIN', adminEmail, 'UPDATE_CLASS', payload.class_id, `Updated class: ${className} (RM${monthlyFee})`);
    return { success: true, message: 'Class information successfully updated.' };
  } else {
    // Create new class
    const newId = 'CLS-' + Utilities.getUuid().slice(0, 8).toUpperCase();
    sheet.appendRow([newId, className, subject, monthlyFee, schedule, 'ACTIVE', now]);
    logAudit_(ss, 'ADMIN', adminEmail, 'CREATE_CLASS', newId, `New class: ${className} (RM${monthlyFee})`);
    return { success: true, message: 'New class successfully added.', class_id: newId };
  }
}

function adminArchiveClass(classId) {
  const adminEmail = assertAdminAuthorized_();
  const ss = getDb_();
  const sheet = ss.getSheetByName(SHEET_NAMES.CLASSES);
  const rowIdx = findRowIndexByCol_(sheet, 1, classId);
  if (rowIdx === -1) throw new Error('Class record not found.');

  const currentStatus = sheet.getRange(rowIdx, 6).getValue();
  const nextStatus = currentStatus === 'ARCHIVED' ? 'ACTIVE' : 'ARCHIVED';
  sheet.getRange(rowIdx, 6).setValue(nextStatus);

  logAudit_(ss, 'ADMIN', adminEmail, 'ARCHIVE_TOGGLE_CLASS', classId, `Class status changed to ${nextStatus}`);
  return { success: true, message: `Class status changed to ${nextStatus}.` };
}

/**
 * Student Management & Guardian Access Codes
 */
function adminGetStudents(searchQuery) {
  assertAdminAuthorized_();
  const ss = getDb_();
  const students = getSheetRecords_(ss, SHEET_NAMES.STUDENTS);
  const q = String(searchQuery || '').trim().toLowerCase();

  return students
    .filter(s => {
      if (!q) return true;
      return String(s.full_name).toLowerCase().includes(q) ||
             String(s.nric).includes(q) ||
             String(s.guardian_name).toLowerCase().includes(q);
    })
    .map(s => {
      const clean = {
        student_id: String(s.student_id || ''),
        nric: String(s.nric || ''),
        full_name: String(s.full_name || ''),
        guardian_name: String(s.guardian_name || ''),
        guardian_phone: String(s.guardian_phone || ''),
        status: String(s.status || 'ACTIVE'),
        created_at: s.created_at instanceof Date ? s.created_at.toISOString() : String(s.created_at || '')
      };
      return clean;
    });
}

function adminSaveStudent(payload) {
  const adminEmail = assertAdminAuthorized_();
  const ss = getDb_();
  const sheet = ss.getSheetByName(SHEET_NAMES.STUDENTS);

  const nric = String(payload.nric || '').replace(/[^0-9]/g, '');
  const fullName = String(payload.full_name || '').trim();
  const guardianName = String(payload.guardian_name || '').trim();
  const guardianPhone = String(payload.guardian_phone || '').trim();

  if (nric.length !== 12) {
    throw new Error('NRIC must contain exactly 12 digits without hyphens.');
  }
  if (!fullName || !guardianName || !guardianPhone) {
    throw new Error('Student full name, guardian name, and phone number are required.');
  }

  const allStudents = getSheetRecords_(ss, SHEET_NAMES.STUDENTS);
  const duplicateNric = allStudents.find(s => String(s.nric) === nric && s.student_id !== payload.student_id);
  if (duplicateNric) {
    throw new Error('This NRIC has already been registered to another student.');
  }

  const now = new Date().toISOString();
  if (payload.student_id) {
    const rowIdx = findRowIndexByCol_(sheet, 1, payload.student_id);
    if (rowIdx === -1) throw new Error('Student record not found.');
    sheet.getRange(rowIdx, 2, 1, 4).setValues([[nric, fullName, guardianName, guardianPhone]]);
    logAudit_(ss, 'ADMIN', adminEmail, 'UPDATE_STUDENT', payload.student_id, `Updated student: ${fullName}`);
    return { success: true, message: 'Student information successfully updated.' };
  } else {
    const newId = 'STD-' + Utilities.getUuid().slice(0, 8).toUpperCase();
    const rawAccessCode = generateRandomAccessCode_();
    const hashedCode = hashAccessCode_(nric, rawAccessCode);
    sheet.appendRow([newId, nric, fullName, guardianName, guardianPhone, hashedCode, 'ACTIVE', now]);
    logAudit_(ss, 'ADMIN', adminEmail, 'CREATE_STUDENT', newId, `Registered new student: ${fullName}`);
    return {
      success: true,
      message: 'Student successfully registered. Please save this Guardian Access Code.',
      generatedAccessCode: rawAccessCode,
      studentName: fullName,
      nric: nric
    };
  }
}

function adminArchiveStudent(studentId) {
  const adminEmail = assertAdminAuthorized_();
  const ss = getDb_();
  const sheet = ss.getSheetByName(SHEET_NAMES.STUDENTS);
  const rowIdx = findRowIndexByCol_(sheet, 1, studentId);
  if (rowIdx === -1) throw new Error('Student record not found.');

  const currentStatus = sheet.getRange(rowIdx, 7).getValue();
  const nextStatus = currentStatus === 'ARCHIVED' ? 'ACTIVE' : 'ARCHIVED';
  sheet.getRange(rowIdx, 7).setValue(nextStatus);

  logAudit_(ss, 'ADMIN', adminEmail, 'ARCHIVE_TOGGLE_STUDENT', studentId, `Student status changed to ${nextStatus}`);
  return { success: true, message: `Student status changed to ${nextStatus}.` };
}

function adminResetAccessCode(studentId) {
  const adminEmail = assertAdminAuthorized_();
  const ss = getDb_();
  const sheet = ss.getSheetByName(SHEET_NAMES.STUDENTS);
  const rowIdx = findRowIndexByCol_(sheet, 1, studentId);
  if (rowIdx === -1) throw new Error('Student record not found.');

  const nric = String(sheet.getRange(rowIdx, 2).getValue());
  const fullName = String(sheet.getRange(rowIdx, 3).getValue());
  const rawAccessCode = generateRandomAccessCode_();
  const hashedCode = hashAccessCode_(nric, rawAccessCode);

  sheet.getRange(rowIdx, 6).setValue(hashedCode);
  logAudit_(ss, 'ADMIN', adminEmail, 'RESET_ACCESS_CODE', studentId, `Reset guardian access code for ${fullName}`);

  return {
    success: true,
    generatedAccessCode: rawAccessCode,
    studentName: fullName,
    nric: nric
  };
}

/**
 * Enrollment Management
 */
function adminGetEnrollments() {
  assertAdminAuthorized_();
  const ss = getDb_();
  const enrollments = getSheetRecords_(ss, SHEET_NAMES.ENROLLMENTS);
  const students = getSheetRecords_(ss, SHEET_NAMES.STUDENTS);
  const classes = getSheetRecords_(ss, SHEET_NAMES.CLASSES);

  const studentMap = {};
  students.forEach(s => { studentMap[String(s.student_id)] = s; });
  const classMap = {};
  classes.forEach(c => { classMap[String(c.class_id)] = c; });

  return enrollments.map(e => {
    const stu = studentMap[String(e.student_id)];
    const cls = classMap[String(e.class_id)];
    const startDateStr = e.start_date instanceof Date ? e.start_date.toISOString().slice(0, 10) : String(e.start_date || '');

    return {
      enrollment_id: String(e.enrollment_id || ''),
      student_id: String(e.student_id || ''),
      student_name: stu ? String(stu.full_name) : 'Not Found',
      student_nric: stu ? String(stu.nric) : '-',
      class_id: String(e.class_id || ''),
      class_name: cls ? String(cls.class_name) : 'Not Found',
      monthly_fee: cls ? Number(cls.monthly_fee) : 0,
      start_date: startDateStr,
      status: String(e.status || 'ACTIVE')
    };
  });
}

function adminSaveEnrollment(payload) {
  const adminEmail = assertAdminAuthorized_();
  const ss = getDb_();
  const sheet = ss.getSheetByName(SHEET_NAMES.ENROLLMENTS);

  if (payload.toggle_id) {
    const rowIdx = findRowIndexByCol_(sheet, 1, payload.toggle_id);
    if (rowIdx === -1) throw new Error('Enrollment record not found.');
    const cur = sheet.getRange(rowIdx, 5).getValue();
    const next = cur === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    sheet.getRange(rowIdx, 5).setValue(next);
    logAudit_(ss, 'ADMIN', adminEmail, 'TOGGLE_ENROLLMENT', payload.toggle_id, `Enrollment status: ${next}`);
    return { success: true, message: `Enrollment status successfully updated to ${next}.` };
  }

  const studentId = String(payload.student_id || '');
  const classId = String(payload.class_id || '');
  const startDate = String(payload.start_date || new Date().toISOString().slice(0, 10));

  if (!studentId || !classId) {
    throw new Error('Please select a student and a class.');
  }

  const existing = getSheetRecords_(ss, SHEET_NAMES.ENROLLMENTS).find(
    e => e.student_id === studentId && e.class_id === classId && e.status === 'ACTIVE'
  );
  if (existing) {
    throw new Error('This student already has an active enrollment for this class.');
  }

  const newId = 'ENR-' + Utilities.getUuid().slice(0, 8).toUpperCase();
  sheet.appendRow([newId, studentId, classId, startDate, 'ACTIVE', new Date().toISOString()]);
  logAudit_(ss, 'ADMIN', adminEmail, 'CREATE_ENROLLMENT', newId, `Enrolled ${studentId} in class ${classId}`);
  return { success: true, message: 'Student successfully enrolled in the class.' };
}

/**
 * Automatic Monthly Fee Generation (Prevents student+class+month duplicates)
 */
function adminGenerateMonthlyFees(year, month) {
  const adminEmail = assertAdminAuthorized_();
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const ss = getDb_();
    const y = Number(year);
    const m = Number(month);
    if (isNaN(y) || isNaN(m) || m < 1 || m > 12) {
      throw new Error('Invalid month or year.');
    }

    const enrollments = getSheetRecords_(ss, SHEET_NAMES.ENROLLMENTS).filter(e => e.status === 'ACTIVE');
    const students = getSheetRecords_(ss, SHEET_NAMES.STUDENTS);
    const classes = getSheetRecords_(ss, SHEET_NAMES.CLASSES);
    const existingFees = getSheetRecords_(ss, SHEET_NAMES.FEES);

    const activeStudentSet = new Set(students.filter(s => s.status === 'ACTIVE').map(s => s.student_id));
    const classMap = {};
    classes.forEach(c => { classMap[c.class_id] = c; });

    // Existing unique keys: student_id|class_id|year-month
    const existingKeys = new Set(existingFees.map(f => String(f.composite_key)));

    const feeSheet = ss.getSheetByName(SHEET_NAMES.FEES);
    const newRows = [];
    const now = new Date().toISOString();
    let skippedCount = 0;

    enrollments.forEach(enr => {
      if (!activeStudentSet.has(enr.student_id)) return;
      const cls = classMap[enr.class_id];
      if (!cls || cls.status !== 'ACTIVE') return;

      const compositeKey = `${enr.student_id}|${enr.class_id}|${y}-${m}`;
      if (existingKeys.has(compositeKey)) {
        skippedCount++;
        return;
      }

      const feeId = `FEE-${y}${String(m).padStart(2, '0')}-${Utilities.getUuid().slice(0, 6).toUpperCase()}`;
      const charge = Number(cls.monthly_fee) || 0;

      newRows.push([
        feeId,
        compositeKey,
        enr.student_id,
        enr.class_id,
        y,
        m,
        charge,
        0,      // verified_paid_amount
        charge, // balance_amount = charge - verified_paid_amount
        0,      // pending_receipt_count
        charge === 0 ? 'PAID' : 'UNPAID',
        now
      ]);
      existingKeys.add(compositeKey);
    });

    if (newRows.length > 0) {
      feeSheet.getRange(feeSheet.getLastRow() + 1, 1, newRows.length, newRows[0].length).setValues(newRows);
    }

    logAudit_(ss, 'ADMIN', adminEmail, 'GENERATE_FEES', `${y}-${m}`, `Created: ${newRows.length}, Skipped (duplicates): ${skippedCount}`);
    return {
      success: true,
      createdCount: newRows.length,
      skippedCount: skippedCount,
      message: `Generation completed: ${newRows.length} new fee records created, ${skippedCount} existing records skipped.`
    };
  } finally {
    lock.releaseLock();
  }
}

function adminGetFees(filters) {
  assertAdminAuthorized_();
  const ss = getDb_();
  const y = Number(filters.year);
  const m = Number(filters.month);
  const classId = String(filters.classId || 'ALL');

  const fees = getSheetRecords_(ss, SHEET_NAMES.FEES);
  const students = getSheetRecords_(ss, SHEET_NAMES.STUDENTS);
  const classes = getSheetRecords_(ss, SHEET_NAMES.CLASSES);

  const studentMap = {};
  students.forEach(s => { studentMap[s.student_id] = s; });
  const classMap = {};
  classes.forEach(c => { classMap[c.class_id] = c; });

  return fees
    .filter(f => {
      const matchY = !y || Number(f.billing_year) === y;
      const matchM = !m || Number(f.billing_month) === m;
      const matchC = classId === 'ALL' || String(f.class_id) === classId;
      return matchY && matchM && matchC;
    })
    .map(f => ({
      fee_id: f.fee_id,
      student_id: f.student_id,
      student_name: studentMap[f.student_id] ? studentMap[f.student_id].full_name : f.student_id,
      student_nric: studentMap[f.student_id] ? studentMap[f.student_id].nric : '-',
      class_id: f.class_id,
      class_name: classMap[f.class_id] ? classMap[f.class_id].class_name : f.class_id,
      billing_year: Number(f.billing_year),
      billing_month: Number(f.billing_month),
      charge_amount: Number(f.charge_amount),
      verified_paid_amount: Number(f.verified_paid_amount),
      balance_amount: Number(f.balance_amount),
      pending_receipt_count: Number(f.pending_receipt_count),
      status: f.status
    }));
}

/**
 * Manual Receipt Verification
 */
function adminGetReceipts(statusFilter) {
  assertAdminAuthorized_();
  const ss = getDb_();
  const receipts = getSheetRecords_(ss, SHEET_NAMES.RECEIPTS);
  const students = getSheetRecords_(ss, SHEET_NAMES.STUDENTS);
  const fees = getSheetRecords_(ss, SHEET_NAMES.FEES);
  const classes = getSheetRecords_(ss, SHEET_NAMES.CLASSES);

  const studentMap = {};
  students.forEach(s => { studentMap[String(s.student_id)] = s; });
  const feeMap = {};
  fees.forEach(f => { feeMap[String(f.fee_id)] = f; });
  const classMap = {};
  classes.forEach(c => { classMap[String(c.class_id)] = c; });

  const filter = String(statusFilter || 'PENDING');

  return receipts
    .filter(r => filter === 'ALL' || String(r.status) === filter)
    .map(r => {
      const fee = feeMap[String(r.fee_id)] || {};
      const cls = classMap[String(fee.class_id)] || {};
      const stu = studentMap[String(r.student_id)] || {};

      // Convert dates/objects into safe strings for google.script.run serialization
      const submittedStr = r.submitted_at instanceof Date ? r.submitted_at.toISOString() : String(r.submitted_at || '');
      const payDateStr = r.payment_date instanceof Date ? r.payment_date.toISOString().slice(0, 10) : String(r.payment_date || '');

      return {
        receipt_id: String(r.receipt_id || ''),
        fee_id: String(r.fee_id || ''),
        student_name: String(stu.full_name || r.student_id || '-'),
        student_nric: String(stu.nric || '-'),
        class_name: String(cls.class_name || '-'),
        billing_period: fee.billing_month ? `${fee.billing_month}/${fee.billing_year}` : '-',
        amount_claimed: Number(r.amount_claimed) || 0,
        payment_date: payDateStr,
        reference_no: String(r.reference_no || '-'),
        drive_file_url: String(r.drive_file_url || '#'),
        status: String(r.status || 'PENDING'),
        admin_note: String(r.admin_note || ''),
        submitted_at: submittedStr
      };
    })
    .reverse();
}

function adminVerifyReceipt(receiptId, decision, note) {
  const adminEmail = assertAdminAuthorized_();
  if (decision !== 'VERIFIED' && decision !== 'REJECTED') {
    throw new Error('Invalid verification decision.');
  }
  if (decision === 'REJECTED' && !String(note || '').trim()) {
    throw new Error('Please provide a reason for rejecting the receipt.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const ss = getDb_();
    const rcpSheet = ss.getSheetByName(SHEET_NAMES.RECEIPTS);
    const feeSheet = ss.getSheetByName(SHEET_NAMES.FEES);

    const rcpRowIdx = findRowIndexByCol_(rcpSheet, 1, receiptId);
    if (rcpRowIdx === -1) throw new Error('Receipt record not found.');

    const currentStatus = rcpSheet.getRange(rcpRowIdx, 10).getValue();
    if (currentStatus !== 'PENDING') {
      throw new Error('This receipt has already been processed.');
    }

    const feeId = String(rcpSheet.getRange(rcpRowIdx, 2).getValue());
    const now = new Date().toISOString();

    // Update receipt status
    rcpSheet.getRange(rcpRowIdx, 10, 1, 5).setValues([[
      decision,
      String(note || '').trim(),
      rcpSheet.getRange(rcpRowIdx, 12).getValue(),
      adminEmail,
      now
    ]]);

    // Recalculate the verified payment amount and outstanding balance in the FEES sheet
    recalculateFeeRecord_(ss, feeSheet, feeId);

    logAudit_(ss, 'ADMIN', adminEmail, `RECEIPT_${decision}`, receiptId, `Fee: ${feeId} | Note: ${note || '-'}`);
    return {
      success: true,
      message: decision === 'VERIFIED' ? 'Receipt successfully verified and fee balance updated.' : 'Receipt has been rejected.'
    };
  } finally {
    lock.releaseLock();
  }
}

function recalculateFeeRecord_(ss, feeSheet, feeId) {
  const feeRowIdx = findRowIndexByCol_(feeSheet, 1, feeId);
  if (feeRowIdx === -1) return;

  const allReceipts = getSheetRecords_(ss, SHEET_NAMES.RECEIPTS).filter(r => String(r.fee_id) === feeId);
  let verifiedSum = 0;
  let pendingCount = 0;

  allReceipts.forEach(r => {
    if (r.status === 'VERIFIED') {
      verifiedSum += Number(r.amount_claimed) || 0;
    } else if (r.status === 'PENDING') {
      pendingCount++;
    }
  });

  const chargeAmount = Number(feeSheet.getRange(feeRowIdx, 7).getValue()) || 0;
  const balanceAmount = chargeAmount - verifiedSum;

  let status = 'UNPAID';
  if (balanceAmount <= 0 && verifiedSum >= chargeAmount) {
    status = 'PAID';
  } else if (pendingCount > 0) {
    status = 'PENDING_VERIFICATION';
  } else if (verifiedSum > 0) {
    status = 'PARTIAL';
  }

  feeSheet.getRange(feeRowIdx, 8, 1, 5).setValues([[
    verifiedSum,
    balanceAmount,
    pendingCount,
    status,
    new Date().toISOString()
  ]]);
}

/**
 * CSV Export, Audit Logs & Settings
 */
function adminExportReportCsv(filters) {
  const adminEmail = assertAdminAuthorized_();
  const rows = adminGetFees(filters);
  const headers = ['Fee ID', 'Student Name', 'NRIC', 'Class', 'Year', 'Month', 'Charge (RM)', 'Verified (RM)', 'Balance (RM)', 'Status'];
  const csvLines = [headers.join(',')];

  rows.forEach(r => {
    const line = [
      r.fee_id,
      `"${String(r.student_name).replace(/"/g, '""')}"`,
      `"'${r.student_nric}"`,
      `"${String(r.class_name).replace(/"/g, '""')}"`,
      r.billing_year,
      r.billing_month,
      r.charge_amount.toFixed(2),
      r.verified_paid_amount.toFixed(2),
      r.balance_amount.toFixed(2),
      r.status
    ];
    csvLines.push(line.join(','));
  });

  const ss = getDb_();
  logAudit_(ss, 'ADMIN', adminEmail, 'EXPORT_CSV', `${filters.year}-${filters.month}`, `Exported ${rows.length} fee records.`);
  return {
    filename: `Tuition_Fee_Report_${filters.year}_${filters.month}.csv`,
    content: csvLines.join('\n')
  };
}

function adminGetAuditLogs(limit) {
  assertAdminAuthorized_();
  const ss = getDb_();
  const logs = getSheetRecords_(ss, SHEET_NAMES.AUDIT_LOGS);
  return logs.slice(-(Number(limit) || 100)).reverse().map(l => ({
    log_id: String(l.log_id || ''),
    timestamp: l.timestamp instanceof Date ? l.timestamp.toISOString() : String(l.timestamp || ''),
    actor_type: String(l.actor_type || ''),
    actor_id: String(l.actor_id || ''),
    action: String(l.action || ''),
    target_id: String(l.target_id || ''),
    details: String(l.details || '')
  }));
}

function adminSaveSettings(settingsObj) {
  const adminEmail = assertAdminAuthorized_();
  const ss = getDb_();
  const sheet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
  const now = new Date().toISOString();

  Object.keys(settingsObj).forEach(key => {
    const val = String(settingsObj[key] || '').trim();
    const rowIdx = findRowIndexByCol_(sheet, 1, key);
    if (rowIdx !== -1) {
      sheet.getRange(rowIdx, 2, 1, 2).setValues([[val, now]]);
    } else {
      sheet.appendRow([key, val, now]);
    }
  });

  logAudit_(ss, 'ADMIN', adminEmail, 'UPDATE_SETTINGS', 'SETTINGS', 'Banking/system settings updated.');
  return { success: true, message: 'System settings successfully saved.' };
}

/**
 * Internal Utility Functions
 */
function getSheetRecords_(ss, sheetName) {
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() <= 1) return [];
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const records = [];
  for (let i = 1; i < data.length; i++) {
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = data[i][j];
    }
    records.push(obj);
  }
  return records;
}

function findRowIndexByCol_(sheet, colIndex, targetValue) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return -1;
  const values = sheet.getRange(2, colIndex, lastRow - 1, 1).getValues();
  for (let i = 0; i < values.length; i++) {
    if (String(values[i][0]) === String(targetValue)) {
      return i + 2;
    }
  }
  return -1;
}

function generateRandomAccessCode_() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

function hashAccessCode_(nric, rawCode) {
  const pepper = PropertiesService.getScriptProperties().getProperty('ACCESS_PEPPER');
  if (!pepper) {
    throw new Error('Incomplete server configuration: ACCESS_PEPPER has not been set.');
  }
  const input = `${String(nric).trim()}:${String(rawCode).trim().toUpperCase()}:${pepper}`;
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, input, Utilities.Charset.UTF_8);
  return digest.map(b => ('0' + ((b < 0 ? b + 256 : b).toString(16))).slice(-2)).join('');
}

function logAudit_(ss, actorType, actorId, action, targetId, details) {
  const sheet = ss.getSheetByName(SHEET_NAMES.AUDIT_LOGS);
  if (!sheet) return;
  const logId = 'LOG-' + Utilities.getUuid().slice(0, 8).toUpperCase();
  sheet.appendRow([logId, new Date().toISOString(), actorType, actorId, action, targetId, details]);
}