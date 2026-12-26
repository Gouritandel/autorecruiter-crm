import * as XLSX from '@e965/xlsx';
const LANGUAGE_ALIASES = {
    en: 'English',
    eng: 'English',
    english: 'English',
    hi: 'Hindi',
    hin: 'Hindi',
    hindi: 'Hindi',
    mr: 'Marathi',
    mar: 'Marathi',
    marathi: 'Marathi',
    gu: 'Gujarati',
    guj: 'Gujarati',
    gujarati: 'Gujarati',
    ta: 'Tamil',
    tam: 'Tamil',
    tamil: 'Tamil',
    te: 'Telugu',
    tel: 'Telugu',
    telugu: 'Telugu',
    kn: 'Kannada',
    kan: 'Kannada',
    kannada: 'Kannada',
    ml: 'Malayalam',
    mal: 'Malayalam',
    malayalam: 'Malayalam',
    bn: 'Bengali',
    ben: 'Bengali',
    bengali: 'Bengali',
    bangla: 'Bengali',
    pa: 'Punjabi',
    pun: 'Punjabi',
    punjabi: 'Punjabi',
    ur: 'Urdu',
    urdu: 'Urdu',
    or: 'Odia',
    odia: 'Odia',
    oriya: 'Odia',
    as: 'Assamese',
    assamese: 'Assamese',
};
function toTitleCase(input) {
    return input
        .replace(/\s+/g, ' ')
        .trim()
        .split(' ')
        .filter(Boolean)
        .map((word) => {
        if (word.length <= 3 && word === word.toUpperCase() && /^[A-Z.]+$/.test(word)) {
            return word; // Preserve abbreviations like MBA, BBA, B.Com
        }
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
        .join(' ');
}
export function cleanPhoneValue(raw) {
    let str = '';
    if (typeof raw === 'number' && Number.isFinite(raw)) {
        str = Math.trunc(raw).toString();
    }
    else {
        str = String(raw ?? '').trim();
        // Handle scientific notation stored as string in CSV/Excel (e.g. "9.82014E+09")
        if (/^\d+(\.\d+)?e[+-]?\d+$/i.test(str)) {
            const n = Number(str);
            if (Number.isFinite(n))
                str = Math.trunc(n).toString();
        }
    }
    let digits = str.replace(/[^0-9]/g, '');
    if (digits.length === 12 && digits.startsWith('91')) {
        digits = digits.slice(2);
    }
    else if (digits.length === 11 && digits.startsWith('0')) {
        digits = digits.slice(1);
    }
    else if (digits.length > 10 && digits.startsWith('91')) {
        digits = digits.slice(-10);
    }
    const valid = digits.length >= 10 && digits.length <= 13;
    const display = digits.length === 10 ? `+91 ${digits.slice(0, 5)} ${digits.slice(5)}` : digits ? `+${digits}` : '';
    return { display, normalized: digits, valid };
}
export function cleanLanguageValue(raw) {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned)
        return 'English';
    // If comma/slash separated (e.g. "Hindi / English"), pick the first recognized language token
    const parts = cleaned.split(/[,/|;&]+/).map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
        const key = part.toLowerCase().replace(/[^a-z]/g, '');
        if (LANGUAGE_ALIASES[key]) {
            return LANGUAGE_ALIASES[key];
        }
    }
    return toTitleCase(parts[0] || cleaned);
}
const HEADER_MATCHERS = {
    candidateId: ['candidateid', 'candidateidno', 'candidateidnumber', 'candidatecode', 'externalcandidateid', 'sourcecandidateid', 'candidateidentifier', 'applicantid', 'personid'],
    jobId: ['jobid', 'jobidno', 'jobcode', 'jdcode', 'jdid', 'externaljobid', 'openingid', 'jobopeningid', 'requisitionid', 'requisitioncode', 'roleid', 'positionid', 'vacancyid'],
    applicationId: ['applicationid', 'applicationcode', 'applicationnumber', 'applicationref'],
    name: ['candidatename', 'candidatesname', 'candidatefullname', 'fullname', 'name', 'candidate', 'nameofcandidate', 'applicantname', 'applicantfullname', 'studentname', 'personname'],
    phone: ['phonenumber', 'phone', 'candidatephone', 'number', 'mobile', 'mobilenumber', 'mobilephone', 'primaryphone', 'mobno', 'phoneno', 'contact', 'contactnumber', 'contactno', 'whatsapp', 'telephone'],
    education: ['education', 'qualification', 'highestqualification', 'degree', 'edu', 'stream'],
    experience: ['experience', 'exp', 'workexperience', 'totalexperience', 'yearsofexperience', 'experienceyears', 'experienceinyears', 'totalyearsofexperience', 'workexp', 'yearsofexp'],
    city: ['city', 'location', 'town', 'currentcity', 'currentlocation', 'address', 'district'],
    area: ['area', 'locality', 'neighborhood', 'neighbourhood', 'suburb', 'residentialarea', 'currentarea'],
    language: ['preferredlanguage', 'language', 'lang', 'languages', 'mothertongue', 'languageknown', 'spokenlanguage'],
    email: ['email', 'emailid', 'emailaddress', 'mail', 'candidateemail', 'candidateemailid'],
    currentRole: ['currentrole', 'occupation', 'currentjobtitle'],
    stage: ['stage', 'callstage'],
    status: ['status', 'callstatus'],
    lastUpdated: ['lastupdated', 'updatedat', 'calldate', 'calldatetime'],
    systemNotes: ['systemnotes', 'notes', 'callnotes', 'aicallsummary', 'callsummary', 'summary', 'aisummary', 'screeningsummary'],
};
function normalizeHeader(h) {
    return String(h ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
}
const CANDIDATE_HEADER_FIELDS = [
    HEADER_MATCHERS.candidateId,
    HEADER_MATCHERS.jobId,
    HEADER_MATCHERS.applicationId,
    HEADER_MATCHERS.education,
    HEADER_MATCHERS.experience,
    HEADER_MATCHERS.city,
    HEADER_MATCHERS.area,
    HEADER_MATCHERS.language,
    HEADER_MATCHERS.email,
    HEADER_MATCHERS.currentRole,
    HEADER_MATCHERS.stage,
    HEADER_MATCHERS.status,
    HEADER_MATCHERS.lastUpdated,
    HEADER_MATCHERS.systemNotes,
    ...Array.from({ length: 7 }, (_, index) => [`q${index + 1}`, `question${index + 1}`, `answer${index + 1}`]),
].flat();
function scoreCandidateHeaderRow(row) {
    const normCells = row.map(normalizeHeader);
    const hasNameAndPhone = [HEADER_MATCHERS.name, HEADER_MATCHERS.phone]
        .every((aliases) => normCells.some((cell) => aliases.includes(cell)));
    if (!hasNameAndPhone)
        return -1;
    const matchedFields = CANDIDATE_HEADER_FIELDS.filter((alias) => normCells.includes(alias));
    const hasExplicitMapping = [...HEADER_MATCHERS.candidateId, ...HEADER_MATCHERS.jobId, ...HEADER_MATCHERS.applicationId]
        .some((alias) => normCells.includes(alias));
    return matchedFields.length + (hasExplicitMapping ? 1 : 0);
}
function findHeaderRowIndex(aoa) {
    let bestIndex = -1;
    let bestScore = -1;
    for (let r = 0; r < aoa.length; r++) {
        const score = scoreCandidateHeaderRow(aoa[r] || []);
        if (score > bestScore) {
            bestIndex = r;
            bestScore = score;
        }
    }
    return bestScore >= 1 ? bestIndex : -1;
}
export async function extractAndCleanCandidateFile(file) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array', raw: true });
    // Pick the first sheet that contains usable rows
    let chosenSheetName = workbook.SheetNames[0] || 'Sheet1';
    let aoa = [];
    let headerIdx = -1;
    let bestHeaderScore = -1;
    for (const name of workbook.SheetNames) {
        const sheet = workbook.Sheets[name];
        if (!sheet)
            continue;
        const candidateAoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
        const candidateHeaderIdx = findHeaderRowIndex(candidateAoa);
        const candidateScore = candidateHeaderIdx >= 0
            ? scoreCandidateHeaderRow(candidateAoa[candidateHeaderIdx] || [])
            : -1;
        if (candidateScore > bestHeaderScore) {
            chosenSheetName = name;
            aoa = candidateAoa;
            headerIdx = candidateHeaderIdx;
            bestHeaderScore = candidateScore;
        }
    }
    if (headerIdx < 0) {
        return {
            sheetName: chosenSheetName,
            totalRawRows: 0,
            cleanedRows: [],
            stats: { phonesFormatted: 0, languagesNormalized: 0, namesCleaned: 0, blankRowsSkipped: 0 },
        };
    }
    const headerCells = (aoa[headerIdx] || []).map(normalizeHeader);
    const findCol = (aliases) => headerCells.findIndex((h) => aliases.includes(h));
    const colCandidateId = findCol(HEADER_MATCHERS.candidateId);
    const colJobId = findCol(HEADER_MATCHERS.jobId);
    const colApplicationId = findCol(HEADER_MATCHERS.applicationId);
    const colName = findCol(HEADER_MATCHERS.name);
    const colPhone = findCol(HEADER_MATCHERS.phone);
    const colEdu = findCol(HEADER_MATCHERS.education);
    const colExperience = findCol(HEADER_MATCHERS.experience);
    const colCity = findCol(HEADER_MATCHERS.city);
    const colArea = findCol(HEADER_MATCHERS.area);
    const colLang = findCol(HEADER_MATCHERS.language);
    const colEmail = findCol(HEADER_MATCHERS.email);
    const colCurrentRole = findCol(HEADER_MATCHERS.currentRole);
    const colStage = findCol(HEADER_MATCHERS.stage);
    const colStatus = findCol(HEADER_MATCHERS.status);
    const colLastUpdated = findCol(HEADER_MATCHERS.lastUpdated);
    const colSystemNotes = findCol(HEADER_MATCHERS.systemNotes);
    const questionCols = Array.from({ length: 7 }, (_, index) => findCol([`q${index + 1}`, `question${index + 1}`, `answer${index + 1}`]));
    const cleanedRows = [];
    let phonesFormatted = 0;
    let languagesNormalized = 0;
    let namesCleaned = 0;
    let blankRowsSkipped = 0;
    for (let r = headerIdx + 1; r < aoa.length; r++) {
        const row = aoa[r] || [];
        const hasAnyValue = row.some((cell) => String(cell ?? '').trim() !== '');
        if (!hasAnyValue) {
            blankRowsSkipped++;
            continue;
        }
        const rawName = colName >= 0 ? String(row[colName] ?? '').trim() : '';
        const rawPhone = colPhone >= 0 ? row[colPhone] : '';
        const rawEdu = colEdu >= 0 ? String(row[colEdu] ?? '').trim() : '';
        const rawExperience = colExperience >= 0 ? String(row[colExperience] ?? '').trim() : '';
        const rawCity = colCity >= 0 ? String(row[colCity] ?? '').trim() : '';
        const rawArea = colArea >= 0 ? String(row[colArea] ?? '').trim() : '';
        const rawLang = colLang >= 0 ? String(row[colLang] ?? '').trim() : '';
        const rawEmail = colEmail >= 0 ? String(row[colEmail] ?? '').trim() : '';
        const rawCandidateId = colCandidateId >= 0 ? String(row[colCandidateId] ?? '').trim() : '';
        const rawApplicationId = colApplicationId >= 0 ? String(row[colApplicationId] ?? '').trim() : '';
        const rawJobId = colJobId >= 0 ? String(row[colJobId] ?? '').trim() : '';
        if (!rawName && !String(rawPhone ?? '').trim()) {
            continue;
        }
        const changesMade = [];
        const cleanName = toTitleCase(rawName.replace(/[^\p{L}\p{N}\s.'-]/gu, ' '));
        if (cleanName !== rawName && rawName) {
            namesCleaned++;
            changesMade.push('Name formatted');
        }
        const phoneInfo = cleanPhoneValue(rawPhone);
        if (phoneInfo.display && phoneInfo.display !== String(rawPhone ?? '').trim()) {
            phonesFormatted++;
            changesMade.push('Phone standardized');
        }
        const cleanLang = rawLang ? cleanLanguageValue(rawLang) : '';
        if (rawLang && cleanLang !== rawLang) {
            languagesNormalized++;
            changesMade.push(`Lang → ${cleanLang}`);
        }
        const cleanCity = rawCity ? toTitleCase(rawCity) : '';
        const cleanEdu = rawEdu ? rawEdu.replace(/\s+/g, ' ').trim() : '';
        const answers = {};
        questionCols.forEach((column, index) => {
            answers[`Q${index + 1}`] = column >= 0 ? String(row[column] ?? '').trim() : '';
        });
        cleanedRows.push({
            external_candidate_id: rawCandidateId,
            job_code: rawJobId,
            full_name: cleanName,
            phone: phoneInfo.display || String(rawPhone ?? '').trim(),
            normalized_phone: phoneInfo.normalized,
            phone_valid: phoneInfo.valid,
            email: rawEmail.toLowerCase(),
            education: cleanEdu,
            experience: rawExperience.replace(/\s+/g, ' ').trim(),
            city: cleanCity,
            area: rawArea ? toTitleCase(rawArea) : '',
            preferred_language: cleanLang,
            occupation: colCurrentRole >= 0 ? String(row[colCurrentRole] ?? '').trim() : '',
            ai_call_details: {
                application_id: rawApplicationId,
                stage: colStage >= 0 ? String(row[colStage] ?? '').trim() : '',
                status: colStatus >= 0 ? String(row[colStatus] ?? '').trim() : '',
                last_updated: colLastUpdated >= 0 ? String(row[colLastUpdated] ?? '').trim() : '',
                system_notes: colSystemNotes >= 0 ? String(row[colSystemNotes] ?? '').trim() : '',
                answers,
            },
            changesMade,
        });
    }
    return {
        sheetName: chosenSheetName,
        totalRawRows: Math.max(0, aoa.length - headerIdx - 1),
        cleanedRows,
        stats: {
            phonesFormatted,
            languagesNormalized,
            namesCleaned,
            blankRowsSkipped,
        },
    };
}
const FEEDBACK_STATUS_HEADERS = [
    'status', 'result', 'outcome', 'decision', 'clientstatus', 'clientresult',
    'clientfeedback', 'feedbackstatus', 'shortliststatus', 'selectionstatus',
    'selectionresult', 'finaldecision', 'hiringstatus', 'selected', 'finalstatus',
];
const FEEDBACK_REMARK_HEADERS = [
    'remark', 'remarks', 'comment', 'comments', 'note', 'notes', 'reason', 'feedback',
    'clientremark', 'clientnote', 'clientcomment', 'feedbackremark',
];
function feedbackStatusPriority(value) {
    const status = String(value ?? '').trim().toLowerCase();
    if (/not\s*selected|not\s*shortlist|reject|not\s*interested|declin|not\s*int|not\s*reachable|unreachable|no\s*answer|join|offer|shortlist|select/.test(status))
        return 3;
    if (/interview|submit/.test(status))
        return 2;
    if (/follow|contact|interest|new|fresh/.test(status))
        return 1;
    return 0;
}
function scoreFeedbackHeaderRow(row) {
    const normCells = row.map(normalizeHeader);
    if (!HEADER_MATCHERS.status.some((alias) => normCells.includes(alias)) &&
        !FEEDBACK_STATUS_HEADERS.some((alias) => normCells.includes(alias))) {
        return -1;
    }
    const identifiers = [
        HEADER_MATCHERS.candidateId,
        HEADER_MATCHERS.jobId,
        HEADER_MATCHERS.phone,
        HEADER_MATCHERS.name,
    ];
    const matchedIdentifiers = identifiers.filter((aliases) => aliases.some((alias) => normCells.includes(alias))).length;
    return matchedIdentifiers > 0 ? matchedIdentifiers + (HEADER_MATCHERS.jobId.some((alias) => normCells.includes(alias)) ? 2 : 0) : -1;
}
function findFeedbackHeaderRowIndex(aoa) {
    let bestIndex = -1;
    let bestScore = -1;
    for (let index = 0; index < aoa.length; index++) {
        const score = scoreFeedbackHeaderRow(aoa[index] || []);
        if (score > bestScore) {
            bestIndex = index;
            bestScore = score;
        }
    }
    return bestIndex;
}
// Parses feedback sheets identified by Candidate ID or legacy name/phone, plus status and optional remark.
export async function extractClientFeedbackFile(file) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array', raw: true });
    const rows = [];
    let totalRawRows = 0;
    let hasStatusColumn = false;
    for (const name of workbook.SheetNames) {
        const sheet = workbook.Sheets[name];
        if (!sheet)
            continue;
        const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
        const headerIdx = findFeedbackHeaderRowIndex(aoa);
        if (headerIdx < 0)
            continue;
        const headerCells = (aoa[headerIdx] || []).map(normalizeHeader);
        const findCol = (aliases) => headerCells.findIndex((h) => aliases.includes(h));
        const colCandidateId = findCol(HEADER_MATCHERS.candidateId);
        const colJobId = findCol(HEADER_MATCHERS.jobId);
        const colName = findCol(HEADER_MATCHERS.name);
        const colPhone = findCol(HEADER_MATCHERS.phone);
        const statusCols = headerCells.flatMap((header, index) =>
            FEEDBACK_STATUS_HEADERS.includes(header) ? [index] : []
        );
        const colRemark = headerCells.findIndex((header, index) =>
            !statusCols.includes(index) && FEEDBACK_REMARK_HEADERS.includes(header)
        );
        hasStatusColumn = hasStatusColumn || statusCols.length > 0;
        totalRawRows += Math.max(0, aoa.length - headerIdx - 1);
        for (let r = headerIdx + 1; r < aoa.length; r++) {
            const row = aoa[r] || [];
            if (!row.some((cell) => String(cell ?? '').trim() !== ''))
                continue;
            const candidateId = colCandidateId >= 0 ? String(row[colCandidateId] ?? '').trim() : '';
            const jobId = colJobId >= 0 ? String(row[colJobId] ?? '').trim() : '';
            const name = colName >= 0 ? String(row[colName] ?? '').trim() : '';
            const phoneInfo = cleanPhoneValue(colPhone >= 0 ? row[colPhone] : '');
            const statusValues = statusCols.map((column) => ({
                value: String(row[column] ?? '').trim(),
                column,
            })).filter(({ value }) => value);
            const status = statusValues.sort((a, b) =>
                feedbackStatusPriority(b.value) - feedbackStatusPriority(a.value) || b.column - a.column
            )[0]?.value || '';
            const remark = colRemark >= 0 ? String(row[colRemark] ?? '').trim() : '';
            if (!candidateId && !name && !phoneInfo.normalized)
                continue;
            rows.push({
                candidate_id: candidateId,
                job_id: jobId,
                name: name ? toTitleCase(name) : '',
                phone: candidateId ? '' : phoneInfo.display || String(colPhone >= 0 ? row[colPhone] ?? '' : '').trim(),
                status,
                remark,
            });
        }
    }
    return { rows, totalRawRows, hasStatusColumn };
}
export function downloadBlankCandidateTemplate() {
    const ws = XLSX.utils.aoa_to_sheet([
        [
            'Candidate ID',
            'Job ID',
            'Application ID',
            'Candidate Name',
            'Email',
            'Phone Number',
            'Education',
            'Current Role',
            'Experience',
            'Stage',
            'Status',
            'City',
            'Area',
            'Last Updated',
            'System Notes',
            'Q1',
            'Q2',
            'Q3',
            'Q4',
            'Q5',
            'Q6',
            'Q7',
            'Preferred Language',
        ],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Candidate Leads');
    XLSX.writeFile(wb, 'autorecruiter_candidate_upload_template.xlsx');
}
export function exportTeamLeadsExcel(leads) {
    const ws = XLSX.utils.json_to_sheet(leads.map((l) => ({
        'Candidate ID': l.external_candidate_id || l.id,
        'Job ID': l.job_code || l.job_opening_id || '',
        'Candidate Name': l.full_name,
        Email: l.email || '—',
        'Phone Number': l.phone,
        Status: l.status,
        Remark: l.last_remark || '—',
        'Handled By': l.assigned_to_name || 'Unassigned',
    })));
    ws['!cols'] = [{ wch: 24 }, { wch: 18 }, { wch: 24 }, { wch: 28 }, { wch: 16 }, { wch: 18 }, { wch: 50 }, { wch: 20 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Team Leads');
    XLSX.writeFile(wb, `Team_Leads_${new Date().toISOString().slice(0, 10)}.xlsx`);
}
export function exportAdminRecruitmentExcel(params) {
    const wb = XLSX.utils.book_new();
    const summarySheet = XLSX.utils.json_to_sheet([
        { Metric: 'Report Period', Value: params.periodLabel },
        { Metric: 'Generated At', Value: new Date().toLocaleString() },
        { Metric: 'Total Candidate Leads', Value: params.metrics.totalLeads },
        { Metric: 'Assigned Leads', Value: params.metrics.assignedLeads },
        { Metric: 'Pending Calls', Value: params.metrics.pendingCalls },
        { Metric: 'Interviews Scheduled', Value: params.metrics.interviews },
        { Metric: 'Total Conversions (Selected + Offer + Joined)', Value: params.metrics.conversions },
        { Metric: 'Joined Candidates', Value: params.metrics.joined },
        { Metric: 'Conversion Rate (%)', Value: `${params.metrics.conversionRate}%` },
    ]);
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Executive Summary');
    const teamSheet = XLSX.utils.json_to_sheet(params.teams.map((t) => ({
        Team: t.teamName,
        Region: t.region,
        'Team Lead': t.leadName,
        'Active Recruiters': t.recruiterCount,
        'Daily Target': t.dailyTarget,
        'Total Leads': t.totalLeads,
        'Pending Calls': t.pendingCalls,
        Interviews: t.interviews,
        Conversions: t.conversions,
        Joined: t.joined,
        'Conversion Rate (%)': t.conversionRate,
    })));
    XLSX.utils.book_append_sheet(wb, teamSheet, 'Team Performance');
    const recruiterSheet = XLSX.utils.json_to_sheet(params.recruiters.map((r) => ({
        Recruiter: r.fullName,
        Email: r.email,
        Team: r.teamName,
        Languages: r.languages.join(', '),
        Status: r.isActive ? 'Active' : 'Inactive',
        'Daily Target': r.dailyTarget,
        'Assigned Leads': r.assignedCount,
        'Pending Calls': r.pendingCalls,
        Interviews: r.interviews,
        Conversions: r.conversions,
        Joined: r.joined,
        'Conversion Rate (%)': r.conversionRate,
    })));
    XLSX.utils.book_append_sheet(wb, recruiterSheet, 'Recruiter Performance');
    const leadsSheet = XLSX.utils.json_to_sheet(params.leads.map((l) => ({
        'Candidate Name': l.full_name,
        Phone: l.phone,
        Education: l.education,
        City: l.city,
        Language: l.preferred_language,
        Status: l.status,
        Team: l.team_name || 'Unassigned',
        'Assigned Recruiter': l.assigned_to_name || 'Unassigned',
        'Job Opening': l.job_title || 'General',
        'Last Remark': l.last_remark,
        'Last Updated': new Date(l.updated_at).toLocaleString(),
    })));
    XLSX.utils.book_append_sheet(wb, leadsSheet, 'Candidate Pipeline');
    const dateStamp = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `Autorecruiter_Recruitment_Report_${dateStamp}.xlsx`);
}
