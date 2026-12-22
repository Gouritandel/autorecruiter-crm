import * as XLSX from 'xlsx';
import type {
  CandidateLead,
  ClientFeedbackRow,
  DashboardMetrics,
  LeadUploadRow,
  RecruiterPerformance,
  TeamPerformance,
} from '../types/portal';

const LANGUAGE_ALIASES: Record<string, string> = {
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

function toTitleCase(input: string): string {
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

export function cleanPhoneValue(raw: unknown): { display: string; normalized: string; valid: boolean } {
  let str = '';
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    str = Math.trunc(raw).toString();
  } else {
    str = String(raw ?? '').trim();
    // Handle scientific notation stored as string in CSV/Excel (e.g. "9.82014E+09")
    if (/^\d+(\.\d+)?e[+-]?\d+$/i.test(str)) {
      const n = Number(str);
      if (Number.isFinite(n)) str = Math.trunc(n).toString();
    }
  }

  let digits = str.replace(/[^0-9]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  } else if (digits.length > 10 && digits.startsWith('91')) {
    digits = digits.slice(-10);
  }

  const valid = digits.length >= 10 && digits.length <= 13;
  const display =
    digits.length === 10 ? `+91 ${digits.slice(0, 5)} ${digits.slice(5)}` : digits ? `+${digits}` : '';

  return { display, normalized: digits, valid };
}

export function cleanLanguageValue(raw: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'English';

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
  name: ['candidatename', 'fullname', 'name', 'candidate', 'nameofcandidate', 'applicantname', 'studentname'],
  phone: ['phonenumber', 'phone', 'mobile', 'mobilenumber', 'mobno', 'phoneno', 'contact', 'contactnumber', 'contactno', 'whatsapp'],
  education: ['education', 'qualification', 'highestqualification', 'degree', 'edu', 'stream'],
  city: ['city', 'location', 'town', 'currentcity', 'currentlocation', 'address', 'district'],
  language: ['preferredlanguage', 'language', 'lang', 'languages', 'mothertongue', 'languageknown', 'spokenlanguage'],
  email: ['email', 'emailid', 'emailaddress', 'mail', 'candidateemail', 'candidateemailid'],
};

function normalizeHeader(h: unknown): string {
  return String(h ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function findHeaderRowIndex(aoa: unknown[][]): number {
  const limit = Math.min(aoa.length, 15);
  for (let r = 0; r < limit; r++) {
    const row = aoa[r] || [];
    const normCells = row.map(normalizeHeader);
    const hasName = normCells.some((c) => HEADER_MATCHERS.name.includes(c));
    const hasPhone = normCells.some((c) => HEADER_MATCHERS.phone.includes(c));
    if (hasName && hasPhone) return r;
  }
  return 0;
}

export interface ExtractedSheetResult {
  sheetName: string;
  totalRawRows: number;
  cleanedRows: Array<LeadUploadRow & { normalized_phone: string; phone_valid: boolean; changesMade: string[] }>;
  stats: {
    phonesFormatted: number;
    languagesNormalized: number;
    namesCleaned: number;
    blankRowsSkipped: number;
  };
}

export async function extractAndCleanCandidateFile(file: File): Promise<ExtractedSheetResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', raw: true });

  // Pick the first sheet that contains usable rows
  let chosenSheetName = workbook.SheetNames[0] || 'Sheet1';
  let aoa: unknown[][] = [];
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;
    const candidateAoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
    if (candidateAoa.length > 1) {
      chosenSheetName = name;
      aoa = candidateAoa;
      break;
    }
  }

  if (aoa.length === 0) {
    return {
      sheetName: chosenSheetName,
      totalRawRows: 0,
      cleanedRows: [],
      stats: { phonesFormatted: 0, languagesNormalized: 0, namesCleaned: 0, blankRowsSkipped: 0 },
    };
  }

  const headerIdx = findHeaderRowIndex(aoa);
  const headerCells = (aoa[headerIdx] || []).map(normalizeHeader);

  const findCol = (aliases: string[]): number => headerCells.findIndex((h) => aliases.includes(h));
  const colName = findCol(HEADER_MATCHERS.name);
  const colPhone = findCol(HEADER_MATCHERS.phone);
  const colEdu = findCol(HEADER_MATCHERS.education);
  const colCity = findCol(HEADER_MATCHERS.city);
  const colLang = findCol(HEADER_MATCHERS.language);
  const colEmail = findCol(HEADER_MATCHERS.email);

  const cleanedRows: ExtractedSheetResult['cleanedRows'] = [];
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
    const rawCity = colCity >= 0 ? String(row[colCity] ?? '').trim() : '';
    const rawLang = colLang >= 0 ? String(row[colLang] ?? '').trim() : '';
    const rawEmail = colEmail >= 0 ? String(row[colEmail] ?? '').trim() : '';

    if (!rawName && !String(rawPhone ?? '').trim()) {
      blankRowsSkipped++;
      continue;
    }

    const changesMade: string[] = [];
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

    const cleanLang = cleanLanguageValue(rawLang);
    if (rawLang && cleanLang !== rawLang) {
      languagesNormalized++;
      changesMade.push(`Lang → ${cleanLang}`);
    } else if (!rawLang) {
      languagesNormalized++;
      changesMade.push('Defaulted Lang → English');
    }

    const cleanCity = rawCity ? toTitleCase(rawCity) : '';
    const cleanEdu = rawEdu ? rawEdu.replace(/\s+/g, ' ').trim() : '';

    cleanedRows.push({
      full_name: cleanName,
      phone: phoneInfo.display || String(rawPhone ?? '').trim(),
      normalized_phone: phoneInfo.normalized,
      phone_valid: phoneInfo.valid,
      email: rawEmail.toLowerCase(),
      education: cleanEdu,
      city: cleanCity,
      preferred_language: cleanLang,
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
  'clientfeedback', 'feedbackstatus', 'shortliststatus', 'selected', 'finalstatus',
];
const FEEDBACK_REMARK_HEADERS = [
  'remark', 'remarks', 'comment', 'comments', 'note', 'notes', 'reason', 'feedback',
  'clientremark', 'clientnote', 'clientcomment', 'feedbackremark',
];

export interface ClientFeedbackExtract {
  rows: ClientFeedbackRow[];
  totalRawRows: number;
  hasStatusColumn: boolean;
}

// Parses a client-sent feedback sheet: needs Name + Phone, plus a Status/Result column
// (Selected / Rejected / Interview Scheduled / etc.) and an optional Remark column.
export async function extractClientFeedbackFile(file: File): Promise<ClientFeedbackExtract> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', raw: true });

  let aoa: unknown[][] = [];
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;
    const candidateAoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
    if (candidateAoa.length > 1) {
      aoa = candidateAoa;
      break;
    }
  }
  if (aoa.length === 0) return { rows: [], totalRawRows: 0, hasStatusColumn: false };

  const headerIdx = findHeaderRowIndex(aoa);
  const headerCells = (aoa[headerIdx] || []).map(normalizeHeader);
  const findCol = (aliases: string[]): number => headerCells.findIndex((h) => aliases.includes(h));

  const colName = findCol(HEADER_MATCHERS.name);
  const colPhone = findCol(HEADER_MATCHERS.phone);
  const colStatus = findCol(FEEDBACK_STATUS_HEADERS);
  const colRemark = findCol(FEEDBACK_REMARK_HEADERS.filter((h) => headerCells.indexOf(h) !== colStatus));

  const rows: ClientFeedbackRow[] = [];
  for (let r = headerIdx + 1; r < aoa.length; r++) {
    const row = aoa[r] || [];
    if (!row.some((cell) => String(cell ?? '').trim() !== '')) continue;
    const name = colName >= 0 ? String(row[colName] ?? '').trim() : '';
    const phoneInfo = cleanPhoneValue(colPhone >= 0 ? row[colPhone] : '');
    const status = colStatus >= 0 ? String(row[colStatus] ?? '').trim() : '';
    const remark = colRemark >= 0 ? String(row[colRemark] ?? '').trim() : '';
    if (!name && !phoneInfo.normalized) continue;
    rows.push({
      name: name ? toTitleCase(name) : '',
      phone: phoneInfo.display || String(colPhone >= 0 ? row[colPhone] ?? '' : '').trim(),
      status,
      remark,
    });
  }

  return { rows, totalRawRows: Math.max(0, aoa.length - headerIdx - 1), hasStatusColumn: colStatus >= 0 };
}

export function downloadBlankCandidateTemplate(): void {
  const ws = XLSX.utils.aoa_to_sheet([
    ['Candidate Name', 'Phone Number', 'Education', 'City', 'Preferred Language'],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Candidate Leads');
  XLSX.writeFile(wb, 'reqra_candidate_upload_template.xlsx');
}

export function exportTeamLeadsExcel(leads: CandidateLead[]): void {
  const ws = XLSX.utils.json_to_sheet(
    leads.map((l) => ({
      'Candidate Name': l.full_name,
      Email: l.email || '—',
      'Phone Number': l.phone,
      'Status (set by recruiter)': l.status,
      Remark: l.last_remark || '—',
      'Handled By': l.assigned_to_name || 'Unassigned',
    }))
  );
  ws['!cols'] = [{ wch: 24 }, { wch: 28 }, { wch: 16 }, { wch: 18 }, { wch: 50 }, { wch: 20 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Team Leads');
  XLSX.writeFile(wb, `Team_Leads_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportAdminRecruitmentExcel(params: {
  periodLabel: string;
  metrics: DashboardMetrics;
  teams: TeamPerformance[];
  recruiters: RecruiterPerformance[];
  leads: CandidateLead[];
}): void {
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

  const teamSheet = XLSX.utils.json_to_sheet(
    params.teams.map((t) => ({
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
    }))
  );
  XLSX.utils.book_append_sheet(wb, teamSheet, 'Team Performance');

  const recruiterSheet = XLSX.utils.json_to_sheet(
    params.recruiters.map((r) => ({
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
    }))
  );
  XLSX.utils.book_append_sheet(wb, recruiterSheet, 'Recruiter Performance');

  const leadsSheet = XLSX.utils.json_to_sheet(
    params.leads.map((l) => ({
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
    }))
  );
  XLSX.utils.book_append_sheet(wb, leadsSheet, 'Candidate Pipeline');

  const dateStamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Reqra_CRM_Recruitment_Report_${dateStamp}.xlsx`);
}
