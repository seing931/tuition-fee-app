# Tuition Fee Management System

A lightweight **Tuition Fee App** built with **Google Apps Script** and **Google Sheets**. Admins can manage classes, students, monthly fees, and receipt verification, while parents only need to enter their child's IC No. (NRIC) and Guardian Access Code to check payment status and upload receipts.

🔗 **Parent Portal Access:** [https://tinyurl.com/tuit-parent](https://tinyurl.com/tuit-parent)

---

## Table of Contents
- [Features Overview](#features-overview)
- [Admin Portal](#admin-portal)
- [Parent Portal](#parent-portal)
- [Tech Stack](#tech-stack)

---

## Features Overview

- **Admin Portal:** Full control over classes, student registrations, enrollments, monthly fee generation, bank/DuitNow settings, and payment receipt verification.
- **Parent Portal:** Simple two-step lookup using the student's NRIC and a unique Guardian Access Code to view outstanding balances, check DuitNow/bank transfer details, upload payment receipts, and track verification history.
- **Automated Calculations:** Prevents duplicate `student + class + month` fee records and calculates balances automatically using `Balance = Charge - Verified Payment`.

---

## Admin Portal

### 1. Main Dashboard
Displays key monthly metrics at a glance—**Active Students**, **Charges This Month**, **Verified Collections**, **Outstanding Arrears**, and **Pending Verifications**—along with an **Annual Charges vs Verified Collections Performance** bar chart filterable by month, year, and class.

![Admin Dashboard](https://github.com/seing931/tuition-fee-app/blob/main/img/Admin%20Dashboard.png?raw=true)

---

### 2. Class Management
Create, edit, or archive tuition classes. Specify the **Class Name**, **Subject**, **Monthly Fee (RM)**, and **Class Schedule**.

![Add New Class](https://github.com/seing931/tuition-fee-app/blob/main/img/Add%20New%20Class.png?raw=true)

---

### 3. Student Directory & Access Codes
Register new students with their 12-digit NRIC (without hyphens), full name, guardian name, and guardian phone number.

![Add New Student](https://github.com/seing931/tuition-fee-app/blob/main/img/Add%20New%20Student.png?raw=true)

Upon registration (or password reset), the system generates a one-time **Guardian Access Code** to share securely with the parent. For security reasons, the code is not stored in plain text and cannot be viewed again after closing the prompt.

![Access Codes](https://github.com/seing931/tuition-fee-app/blob/main/img/Access%20Codes.png?raw=true)

---

### 4. Class Enrollments
Enroll active students into active classes with a designated start date, view active class assignments and fees, or terminate enrollments when a student leaves a class.

![Enroll Student Lists](https://github.com/seing931/tuition-fee-app/blob/main/img/Enroll%20Student%20Lists.png?raw=true)

---

### 5. Monthly Fee Management
Generate monthly fee records in bulk for all active enrollments using the **Generate Fees for Selected Month** button. Track each student's charge, verified payments, remaining balance, and payment status (`Unpaid` / `Paid`).

![Monthly Fee](https://github.com/seing931/tuition-fee-app/blob/main/img/Monthly%20Fee.png?raw=true)

---

### 6. Bank & Tuition Centre Settings
Configure the **Tuition Centre Name**, **Bank Name**, **Bank Account Number**, **Account Holder Name**, and an optional **Google Drive DuitNow QR File ID**. These details are dynamically displayed to parents inside the Parent Portal.

![Bank Settings](https://github.com/seing931/tuition-fee-app/blob/main/img/Bank%20Settings.png?raw=true)

---

## Parent Portal

Parents and guardians can access the portal directly at: **[https://tinyurl.com/tuit-parent](https://tinyurl.com/tuit-parent)**

### 1. Secure Login
Parents enter their child's **NRIC** and the **Guardian Access Code** provided by the tuition centre administrator to view the fee account.

![Parent Portal](https://github.com/seing931/tuition-fee-app/blob/main/img/Parent%20Portal.png?raw=true)

---

### 2. Upload Payment Receipt
After transferring the fee via bank transfer or DuitNow QR, parents click **Upload Receipt** next to the corresponding month/class and submit:
- **Amount Paid (RM)**
- **Bank Transaction Date**
- **Transaction Reference No.** (optional)
- **Receipt Attachment** (`JPEG`, `PNG`, or `PDF`, maximum 5MB)

![Parent Upload Receipt](https://github.com/seing931/tuition-fee-app/blob/main/img/Parent%20Upload%20Receipt.png?raw=true)

---

### 3. Fee Statement & Verification Status
Once the administrator verifies the submitted receipt, the status updates from **Pending Verification** to **Verified**, the monthly fee status changes to **Paid**, and the total outstanding balance automatically updates to `RM 0.00`. Parents can also review their full **Submitted Payment Receipt History**.

![After Admin Verify](https://github.com/seing931/tuition-fee-app/blob/main/img/After%20Admin%20Verify.png?raw=true)

---

## Tech Stack
- **Backend & Web App Hosting:** Google Apps Script
- **Database:** Google Sheets
- **File Storage:** Google Drive (receipt attachments & DuitNow QR code)
