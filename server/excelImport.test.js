import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from '@e965/xlsx';
import { extractAndCleanCandidateFile, extractClientFeedbackFile } from '../src/utils/excelFeatures.js';
test('finds the candidate sheet and ignores blank rows and unrelated columns', async () => {
    const unrelatedSheet = XLSX.utils.aoa_to_sheet([
        ['Report notes'],
        ['Candidate Name', 'Phone Number', 'Education'],
        ['Not a pool row', '9876543210', 'Graduate'],
    ]);
    const candidateRows = [['Exported call records']];
    for (let index = 0; index < 18; index++)
        candidateRows.push([]);
    candidateRows.push([
        'Candidate ID',
        'Application ID',
        'Candidate Name',
        'Email',
        'Phone Number',
        'Current Role',
        'Experience',
        'Stage',
        'Status',
        'City',
        'Area',
        'Language',
        'Last Updated',
        'System Notes',
        'Q1',
        'Q2',
        'Q3',
        'Q4',
        'Q5',
        'Q6',
        'Q7',
        'Irrelevant Export Column',
    ]);
    candidateRows.push([]);
    candidateRows.push([
        'C-101',
        'JOB-77',
        'Test Person',
        'test@example.com',
        '9876543210',
        'Sales',
        '2 years',
        'Completed',
        'Interested',
        'Pune',
        'Kothrud',
        'Hindi',
        '2026-12-24',
        'Call summary',
        'A1',
        'A2',
        'A3',
        'A4',
        'A5',
        'A6',
        'A7',
        'ignore me',
    ]);
    candidateRows.push(['Footer text that is not a candidate']);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, unrelatedSheet, 'Notes');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(candidateRows), 'Calls');
    const file = new globalThis.File([XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })], 'calls.xlsx');
    const result = await extractAndCleanCandidateFile(file);
    assert.equal(result.sheetName, 'Calls');
    assert.equal(result.cleanedRows.length, 1);
    assert.equal(result.stats.blankRowsSkipped, 1);
    assert.equal(result.cleanedRows[0].external_candidate_id, 'C-101');
    assert.equal(result.cleanedRows[0].job_code, '');
    assert.equal(result.cleanedRows[0].ai_call_details.application_id, 'JOB-77');
    assert.equal(result.cleanedRows[0].education, '');
    assert.equal(result.cleanedRows[0].area, 'Kothrud');
    assert.equal(result.cleanedRows[0].preferred_language, 'Hindi');
    assert.equal(result.cleanedRows[0].ai_call_details.answers.Q7, 'A7');
    assert.equal('Irrelevant Export Column' in result.cleanedRows[0], false);
});
test('extracts education when the source sheet has it', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['Candidate ID', 'Job ID', 'Name', 'Phone', 'Qualification', 'City', 'Area', 'Language', 'Email'],
        ['C-202', 'JOB-88', 'Another Person', '9876543211', 'Graduate', 'Mumbai', 'Andheri', 'Marathi', 'another@example.com'],
    ]), 'Candidates');
    const file = new globalThis.File([XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })], 'candidates.xlsx');
    const result = await extractAndCleanCandidateFile(file);
    assert.equal(result.cleanedRows[0].education, 'Graduate');
    assert.equal(result.cleanedRows[0].area, 'Andheri');
    assert.equal(result.cleanedRows[0].preferred_language, 'Marathi');
    assert.equal(result.cleanedRows[0].email, 'another@example.com');
});
test('finds AI tracker sheets without Candidate ID or Job ID columns', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['Candidate Name', 'Email', 'Phone Number', 'Current Role', 'Experience', 'Stage', 'Status', 'City', 'Last Updated', 'System Notes', 'Q1', 'Q2'],
        ['Sample Candidate', 'sample@example.com', '9876543210', 'Support', '2 years', 'SCREENING', 'SHORTLISTED', 'Bengaluru', '2026-12-24', 'Sample note', 'Yes', 'No'],
    ]), 'Tracker');
    const file = new globalThis.File([XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })], 'tracker.xlsx');
    const result = await extractAndCleanCandidateFile(file);
    assert.equal(result.sheetName, 'Tracker');
    assert.equal(result.cleanedRows.length, 1);
    assert.equal(result.cleanedRows[0].external_candidate_id, '');
    assert.equal(result.cleanedRows[0].job_code, '');
    assert.equal(result.cleanedRows[0].full_name, 'Sample Candidate');
    assert.equal(result.cleanedRows[0].email, 'sample@example.com');
    assert.equal(result.cleanedRows[0].ai_call_details.status, 'SHORTLISTED');
});
test('keeps Application ID separate from Job ID and extracts AI call summary', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['Candidate ID', 'Application ID', 'Candidate Name', 'Email', 'Phone Number', 'City', 'Area', 'Education', 'AI Call Summary'],
        ['C-303', 'APP-303', 'Mapped Candidate', 'candidate@example.com', '9876543212', 'Bengaluru', 'Indiranagar', 'Graduate', 'Passed all job screening questions.'],
    ]), 'Tracker');
    const file = new globalThis.File([XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })], 'tracker.xlsx');
    const result = await extractAndCleanCandidateFile(file);
    assert.equal(result.cleanedRows.length, 1);
    assert.equal(result.cleanedRows[0].external_candidate_id, 'C-303');
    assert.equal(result.cleanedRows[0].job_code, '');
    assert.equal(result.cleanedRows[0].ai_call_details.application_id, 'APP-303');
    assert.equal(result.cleanedRows[0].ai_call_details.system_notes, 'Passed all job screening questions.');
    assert.equal(result.cleanedRows[0].area, 'Indiranagar');
});
test('lazy spreadsheet import keeps legacy XLS and CSV support', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['Candidate Name', 'Phone Number', 'City'],
        ['Legacy Candidate', '9876543210', 'Pune'],
    ]), 'Candidates');
    const xlsFile = new globalThis.File(
        [XLSX.write(workbook, { bookType: 'biff8', type: 'array' })],
        'candidates.xls'
    );
    const csvFile = new globalThis.File(
        ['Candidate Name,Phone Number,City\nCSV Candidate,9876543211,Mumbai'],
        'candidates.csv',
        { type: 'text/csv' }
    );

    for (const [file, expectedName] of [[xlsFile, 'Legacy Candidate'], [csvFile, 'CSV Candidate']]) {
        const result = await extractAndCleanCandidateFile(file);
        assert.equal(result.cleanedRows.length, 1);
        assert.equal(result.cleanedRows[0].full_name, expectedName);
        assert.equal(result.cleanedRows[0].phone_valid, true);
    }
});
test('extracts ID-only interview outcome rows and remarks', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['Client interview outcome sheet'],
        ['Candidate ID', 'Job ID', 'Status', 'Remark'],
        ['C-401', 'JOB-44', 'Selected', 'Offer approved'],
    ]), 'Outcomes');
    const file = new globalThis.File([XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })], 'outcomes.xlsx');
    const result = await extractClientFeedbackFile(file);

    assert.equal(result.hasStatusColumn, true);
    assert.equal(result.rows.length, 1);
    assert.deepEqual(result.rows[0], {
        candidate_id: 'C-401',
        job_id: 'JOB-44',
        name: '',
        phone: '',
        status: 'Selected',
        remark: 'Offer approved',
    });
});
test('extracts candidate ID, candidate name, and Selected feedback together', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['Candidate ID', 'Candidate Name', 'Status'],
        ['C-402', 'Example Candidate', 'Selected'],
    ]), 'Outcomes');
    const file = new globalThis.File([XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })], 'outcomes.xlsx');
    const result = await extractClientFeedbackFile(file);

    assert.deepEqual(result.rows[0], {
        candidate_id: 'C-402',
        job_id: '',
        name: 'Example Candidate',
        phone: '',
        status: 'Selected',
        remark: '',
    });
});
test('maps varied headers across all feedback sheets and ignores unrelated columns', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['Client export'],
        ['Candidate Code', "Candidate's Name", 'JD Code', 'Selection Status', 'Internal Note'],
        ['C-403', 'Example Candidate', 'JD-51', 'Selected', 'Ignore this'],
    ]), 'First outcomes');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['Candidate ID No.', 'Applicant Name', 'Requisition Code', 'Final Decision', 'Department'],
        ['C-404', 'Other Candidate', 'REQ-8', 'Joined', 'Ignore this too'],
    ]), 'Second outcomes');
    const file = new globalThis.File([XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })], 'outcomes.xlsx');
    const result = await extractClientFeedbackFile(file);

    assert.equal(result.hasStatusColumn, true);
    assert.equal(result.rows.length, 2);
    assert.deepEqual(result.rows.map(({ candidate_id, name, job_id, status }) => ({
        candidate_id,
        name,
        job_id,
        status,
    })), [
        { candidate_id: 'C-403', name: 'Example Candidate', job_id: 'JD-51', status: 'Selected' },
        { candidate_id: 'C-404', name: 'Other Candidate', job_id: 'REQ-8', status: 'Joined' },
    ]);
});
test('uses the outcome value in duplicate Status columns and ignores tracker details', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['Job ID', 'Candidate ID', 'Name', 'Email', 'Phone', 'Current Role', 'Experience', 'Stage', 'Status', 'Location', 'Last Updated', 'Status'],
        ['JOB-52', 'C-405', 'Tracker Candidate', 'ignore@example.com', '9876543210', 'Support', '2 years', 'SCREENING', 'In Progress', 'Pune', '2026-12-26', 'Selected'],
    ]), 'Tracker');
    const file = new globalThis.File([XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })], 'tracker.xlsx');
    const result = await extractClientFeedbackFile(file);

    assert.equal(result.rows.length, 1);
    assert.deepEqual(result.rows[0], {
        candidate_id: 'C-405',
        job_id: 'JOB-52',
        name: 'Tracker Candidate',
        phone: '',
        status: 'Selected',
        remark: '',
    });
});
test('continues to parse legacy feedback sheets by name and phone', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['Candidate Name', 'Phone Number', 'Status', 'Remark'],
        ['Legacy Candidate', '9876543210', 'Interview Scheduled', 'Monday'],
    ]), 'Feedback');
    const file = new globalThis.File([XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })], 'feedback.xlsx');
    const result = await extractClientFeedbackFile(file);

    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].candidate_id, '');
    assert.equal(result.rows[0].job_id, '');
    assert.equal(result.rows[0].name, 'Legacy Candidate');
    assert.equal(result.rows[0].phone, '+91 98765 43210');
    assert.equal(result.rows[0].status, 'Interview Scheduled');
});
