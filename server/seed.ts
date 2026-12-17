import crypto from 'node:crypto';
import { db } from './db';
import { hashPassword } from './auth';

const DEMO_PASSWORD = 'Demo@12345';

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

function insertClient(name: string, industry: string, city: string): string {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO client_companies (id, name, industry, contact_person, contact_email, contact_phone, city, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).run(id, name, industry, `${name} HR Team`, `hr@${name.toLowerCase().replace(/[^a-z]/g, '')}.example`, '+91 90000 00000', city);
  return id;
}

function insertJob(clientId: string, title: string, city: string, languages: string[], salary: string, description = ''): string {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO job_openings (id, client_id, title, department, city, required_languages, min_education, salary_range, description, positions_total, positions_filled, status)
    VALUES (?, ?, ?, 'Sales & Operations', ?, ?, 'Graduate', ?, ?, 25, 4, 'open')
  `).run(id, clientId, title, city, JSON.stringify(languages), salary, description);
  return id;
}

function insertTeam(name: string, clientId: string, jobId: string, region: string): string {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO teams (id, name, region, description, client_id, job_opening_id, daily_recruiter_quota, carryover_days, daily_target, is_active)
    VALUES (?, ?, ?, ?, ?, ?, 10, 2, 100, 1)
  `).run(id, name, region, `Recruitment team for ${name}`, clientId, jobId);
  return id;
}

function insertUser(opts: {
  name: string;
  email: string;
  role: 'admin' | 'team_lead' | 'recruiter';
  teamId?: string | null;
  languages?: string[];
  dailyTarget?: number;
}): string {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO profiles (id, full_name, email, password_hash, phone, role, team_id, languages, daily_target, weekly_target, monthly_target, notice_period_days, notice_start_date, is_active, last_active_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 30, ?, 1, ?)
  `).run(
    id,
    opts.name,
    opts.email,
    hashPassword(DEMO_PASSWORD),
    '+91 98765 43210',
    opts.role,
    opts.teamId || null,
    JSON.stringify(opts.languages || ['English']),
    opts.dailyTarget || 10,
    (opts.dailyTarget || 10) * 5,
    (opts.dailyTarget || 10) * 20,
    now,
    now
  );
  return id;
}

function insertLead(opts: {
  name: string;
  phone: string;
  language: string;
  city: string;
  education?: string;
  occupation?: string;
  jobPreference?: string;
  region?: string;
  status?: string;
  classification?: string;
  teamId?: string | null;
  clientId?: string | null;
  jobId?: string | null;
  assignedTo?: string | null;
  leadKind?: string;
  isSharedPool?: boolean;
  originTeamId?: string | null;
  originClientId?: string | null;
  joinedCompanyAt?: string | null;
  consent?: boolean;
  dnc?: boolean;
  referredBy?: string | null;
  pendingSince?: string | null;
  batchNumber?: number;
  batchUnlocked?: boolean;
  sourceBatch?: string;
}): string {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO candidate_leads (
      id, full_name, phone, normalized_phone, email, education, city, preferred_language,
      occupation, job_preference, region, consent_given, do_not_contact, status, slot,
      classification, rejection_reason, referred_by, team_id, client_id, assigned_to, job_opening_id,
      source_batch, lead_kind, is_shared_pool, origin_team_id, origin_client_id, pending_since, processed_at,
      batch_number, batch_unlocked, joined_company_at, assigned_at, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unclassified', ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    opts.name,
    opts.phone,
    opts.phone.replace(/\D/g, '').slice(-10),
    `${opts.phone.replace(/\D/g, '').slice(-10)}@demo.neurotransformers.in`,
    opts.education || 'Graduate',
    opts.city,
    opts.language,
    opts.occupation || 'Sales Executive',
    opts.jobPreference || 'Client-facing role',
    opts.region || opts.city,
    opts.consent === false ? 0 : 1,
    opts.dnc ? 1 : 0,
    opts.status || 'New Lead',
    opts.classification || 'unclassified',
    opts.referredBy || null,
    opts.teamId || null,
    opts.clientId || null,
    opts.assignedTo || null,
    opts.jobId || null,
    opts.sourceBatch || 'Demo Dataset',
    opts.leadKind || 'team',
    opts.isSharedPool ? 1 : 0,
    opts.originTeamId || opts.teamId || null,
    opts.originClientId || opts.clientId || null,
    opts.pendingSince || null,
    opts.classification && opts.classification !== 'unclassified' ? now : null,
    opts.batchNumber || 0,
    opts.batchUnlocked ? 1 : 0,
    opts.joinedCompanyAt || (opts.status === 'Joined' ? now : null),
    opts.assignedTo ? now : null,
    opts.assignedTo || null,
    now,
    now
  );
  return id;
}

function insertHistory(leadId: string, status: string, remark: string): void {
  db.prepare(`
    INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by_name, changed_at)
    VALUES (?, ?, NULL, ?, ?, 'Demo Seeder', ?)
  `).run(crypto.randomUUID(), leadId, status, remark, new Date().toISOString());
}

export function seedDemoData(): boolean {
  const count = Number((db.prepare('SELECT COUNT(*) as cnt FROM profiles').get() as { cnt: number }).cnt || 0);
  if (count > 0) return false;

  db.exec('BEGIN IMMEDIATE');
  try {
    const paytm = insertClient('Paytm', 'FinTech', 'Noida');
    const bajaj = insertClient('Bajaj Finance', 'Financial Services', 'Pune');
    const swiggy = insertClient('Swiggy', 'Consumer Technology', 'Bengaluru');

    const paytmJob = insertJob(paytm, 'Paytm Field Sales Executive', 'Pan India', ['Hindi', 'English'], '₹28,000 - ₹45,000 CTC', 'Doorstep onboarding and merchant activation for Paytm payment products. Target: 15+ merchant signups per day. Work from assigned territory with weekly payouts.');
    const bajajJob = insertJob(bajaj, 'Bajaj Relationship Manager', 'Pune / Mumbai', ['Hindi', 'Marathi', 'Gujarati'], '₹32,000 - ₹52,000 CTC', 'Manage existing loan customers, cross-sell Bajaj Finance products and ensure repayment discipline. Hybrid field role with quarterly incentives.');
    const swiggyJob = insertJob(swiggy, 'Swiggy Market Operations Executive', 'Bengaluru', ['English', 'Kannada', 'Telugu'], '₹24,000 - ₹38,000 CTC', 'Coordinate restaurant onboarding, peak-hour delivery quality and rider availability for Swiggy dark stores.');

    const paytmTeam = insertTeam('Paytm Sales Recruitment', paytm, paytmJob, 'North & West India');
    const bajajTeam = insertTeam('Bajaj Collections Recruitment', bajaj, bajajJob, 'West India');
    const swiggyTeam = insertTeam('Swiggy Ops Recruitment', swiggy, swiggyJob, 'South India');

    const adminId = insertUser({ name: 'Aarav Shah', email: 'admin@neurotransformers.demo', role: 'admin' });
    const apalaId = insertUser({ name: 'Apala Sharma', email: 'apala@neurotransformers.demo', role: 'team_lead', teamId: paytmTeam, languages: ['Hindi', 'English'] });
    const vikramId = insertUser({ name: 'Vikram Shah', email: 'vikram@neurotransformers.demo', role: 'team_lead', teamId: bajajTeam, languages: ['Hindi', 'Marathi', 'Gujarati'] });
    const meeraId = insertUser({ name: 'Meera Iyer', email: 'meera@neurotransformers.demo', role: 'team_lead', teamId: swiggyTeam, languages: ['English', 'Kannada'] });

    const priyaId = insertUser({ name: 'Priya Nair', email: 'priya@neurotransformers.demo', role: 'recruiter', teamId: paytmTeam, languages: ['Hindi', 'English', 'Tamil'], dailyTarget: 10 });
    const rohanId = insertUser({ name: 'Rohan Mehta', email: 'rohan@neurotransformers.demo', role: 'recruiter', teamId: paytmTeam, languages: ['Hindi', 'English'], dailyTarget: 10 });
    const snehaId = insertUser({ name: 'Sneha Kulkarni', email: 'sneha@neurotransformers.demo', role: 'recruiter', teamId: bajajTeam, languages: ['Marathi', 'Hindi', 'Gujarati'], dailyTarget: 10 });
    const arjunId = insertUser({ name: 'Arjun Reddy', email: 'arjun@neurotransformers.demo', role: 'recruiter', teamId: swiggyTeam, languages: ['Telugu', 'English', 'Kannada'], dailyTarget: 10 });

    db.prepare('UPDATE teams SET lead_id = ? WHERE id = ?').run(apalaId, paytmTeam);
    db.prepare('UPDATE teams SET lead_id = ? WHERE id = ?').run(vikramId, bajajTeam);
    db.prepare('UPDATE teams SET lead_id = ? WHERE id = ?').run(meeraId, swiggyTeam);

    const leadNames = [
      ['Amit Verma', '9876500101', 'Hindi'],
      ['Neha Gupta', '9876500102', 'Hindi'],
      ['Karan Singh', '9876500103', 'English'],
      ['Pooja Sharma', '9876500104', 'Hindi'],
      ['Vivek Kumar', '9876500105', 'English'],
      ['Ishita Rao', '9876500106', 'Hindi'],
      ['Manish Yadav', '9876500107', 'English'],
      ['Ritika Joshi', '9876500108', 'Hindi'],
      ['Suresh Patel', '9876500109', 'Gujarati'],
      ['Anjali Das', '9876500110', 'Bengali'],
      ['Farhan Ali', '9876500111', 'Hindi'],
      ['Kavya Menon', '9876500112', 'Tamil'],
    ];
    const cities = ['Delhi', 'Jaipur', 'Lucknow', 'Ahmedabad', 'Surat', 'Pune', 'Mumbai', 'Indore', 'Nagpur', 'Kolkata', 'Hyderabad', 'Chennai'];

    // Assigned demo batches: first five unlocked, next two locked until batch one is processed.
    leadNames.slice(0, 7).forEach((l, idx) => {
      const assignedTo = idx < 5 ? priyaId : rohanId;
      const id = insertLead({
        name: l[0],
        phone: l[1],
        language: l[2],
        city: cities[idx],
        teamId: paytmTeam,
        clientId: paytm,
        jobId: paytmJob,
        assignedTo,
        batchNumber: 1,
        batchUnlocked: true,
        sourceBatch: 'Paytm Demo Batch A',
      });
      insertHistory(id, 'New Lead', 'Seeded assigned lead for freelancer workspace demo');
    });

    leadNames.slice(7, 12).forEach((l, idx) => {
      const id = insertLead({
        name: l[0],
        phone: l[1],
        language: l[2],
        city: cities[idx + 7],
        teamId: paytmTeam,
        clientId: paytm,
        jobId: paytmJob,
        sourceBatch: 'Paytm Demo Batch B',
      });
      insertHistory(id, 'New Lead', 'Seeded unassigned lead for TL distribution demo');
    });

    const bajajLeads = [
      ['Rahul Deshmukh', '9876500201', 'Marathi'],
      ['Meera Shah', '9876500202', 'Gujarati'],
      ['Nilesh Patil', '9876500203', 'Hindi'],
      ['Divya Nair', '9876500204', 'English'],
      ['Kunal Shah', '9876500205', 'Gujarati'],
      ['Pallavi Joshi', '9876500206', 'Marathi'],
    ];
    bajajLeads.forEach((l, idx) => {
      insertLead({
        name: l[0],
        phone: l[1],
        language: l[2],
        city: ['Pune', 'Mumbai', 'Nashik', 'Ahmedabad', 'Surat', 'Satara'][idx],
        teamId: bajajTeam,
        clientId: bajaj,
        jobId: bajajJob,
        assignedTo: idx < 5 ? snehaId : null,
        batchNumber: idx < 5 ? 1 : 0,
        batchUnlocked: idx < 5,
        sourceBatch: 'Bajaj Demo Batch',
      });
    });

    const swiggyLeads = [
      ['Ravi Teja', '9876500301', 'Telugu'],
      ['Ananya Iyer', '9876500302', 'English'],
      ['Siddharth Rao', '9876500303', 'Kannada'],
      ['Nandini Reddy', '9876500304', 'Telugu'],
      ['Kiran Kumar', '9876500305', 'English'],
    ];
    swiggyLeads.forEach((l, idx) => {
      insertLead({
        name: l[0],
        phone: l[1],
        language: l[2],
        city: ['Bengaluru', 'Mysuru', 'Hubli', 'Vizag', 'Chennai'][idx],
        teamId: swiggyTeam,
        clientId: swiggy,
        jobId: swiggyJob,
        assignedTo: arjunId,
        batchNumber: 1,
        batchUnlocked: true,
        sourceBatch: 'Swiggy Demo Batch',
      });
    });

    // Shared pool candidates with call history and consent captured.
    const poolLeads = [
      ['Shared Pool Candidate - Hindi', '9876500401', 'Hindi', 'Lucknow'],
      ['Shared Pool Candidate - Marathi', '9876500402', 'Marathi', 'Pune'],
      ['Shared Pool Candidate - Tamil', '9876500403', 'Tamil', 'Chennai'],
    ];
    for (const [name, phone, lang, city] of poolLeads) {
      const id = insertLead({
        name,
        phone,
        language: lang,
        city,
        originTeamId: paytmTeam,
        originClientId: paytm,
        teamId: paytmTeam,
        clientId: paytm,
        jobId: paytmJob,
        leadKind: 'shared_pool',
        isSharedPool: true,
        classification: 'pending',
        status: 'Follow-up',
        pendingSince: daysAgo(3),
        sourceBatch: 'Shared Pool Seed',
      });
      insertHistory(id, 'Shared Pool', 'Moved into shared pool after pending follow-up window');
    }

    // One self-referral already in the interested lane and one pending lead that automation can recycle.
    const referralId = insertLead({
      name: 'Demo Self Referral',
      phone: '9876500501',
      language: 'Hindi',
      city: 'Delhi',
      teamId: paytmTeam,
      clientId: paytm,
      jobId: paytmJob,
      assignedTo: priyaId,
      referredBy: priyaId,
      leadKind: 'self_referral',
      classification: 'interested',
      status: 'Interested',
      batchNumber: 2,
      batchUnlocked: false,
      sourceBatch: 'Personal Referral',
    });
    insertHistory(referralId, 'Interested', 'Personal referral submitted by Priya Nair');

    const stalePendingId = insertLead({
      name: 'Pending Auto Pool Candidate',
      phone: '9876500502',
      language: 'English',
      city: 'Mumbai',
      teamId: paytmTeam,
      clientId: paytm,
      jobId: paytmJob,
      assignedTo: rohanId,
      classification: 'pending',
      status: 'Follow-up',
      pendingSince: daysAgo(4),
      batchNumber: 2,
      batchUnlocked: false,
      sourceBatch: 'Pending Automation Demo',
    });
    insertHistory(stalePendingId, 'Pending', 'Candidate requested callback after two working days');

    // Wallet demo records: one still vesting, one already eligible for admin approval.
    db.prepare(`
      INSERT INTO recruiter_earnings (id, recruiter_id, lead_id, client_id, job_opening_id, incentive_type, amount, candidate_joined_at, vesting_days_required, candidate_tenure_completed, status, notes)
      VALUES (?, ?, ?, ?, ?, 'regular', 500, ?, 60, 0, 'pending', 'Demo regular conversion pending 60-day retention')
    `).run(crypto.randomUUID(), priyaId, referralId, paytm, paytmJob, daysAgo(20));

    const joinedLeadId = insertLead({
      name: 'Joined Retention Candidate',
      phone: '9876500503',
      language: 'Hindi',
      city: 'Delhi',
      teamId: paytmTeam,
      clientId: paytm,
      jobId: paytmJob,
      assignedTo: rohanId,
      classification: 'interested',
      status: 'Joined',
      joinedCompanyAt: daysAgo(65),
      batchNumber: 2,
      batchUnlocked: false,
      sourceBatch: 'Retention Demo',
    });
    db.prepare(`
      INSERT INTO recruiter_earnings (id, recruiter_id, lead_id, client_id, job_opening_id, incentive_type, amount, candidate_joined_at, vesting_days_required, candidate_tenure_completed, status, notes)
      VALUES (?, ?, ?, ?, ?, 'self_referral', 1000, ?, 60, 1, 'eligible', 'Demo referral completed 60-day retention')
    `).run(crypto.randomUUID(), rohanId, joinedLeadId, paytm, paytmJob, daysAgo(65));

    db.prepare(`
      INSERT INTO audit_logs (id, actor_id, actor_name, actor_role, action, entity_type, entity_id, details)
      VALUES (?, ?, 'Demo Seeder', 'system', 'DEMO_DATA_SEEDED', 'portal', 'demo', ?)
    `).run(crypto.randomUUID(), adminId, JSON.stringify({ accounts: ['admin@neurotransformers.demo', 'apala@neurotransformers.demo', 'priya@neurotransformers.demo'] }));

    db.exec('COMMIT');
    return true;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
