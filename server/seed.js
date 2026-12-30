import crypto from 'node:crypto';
import { db, withDatabaseContext } from './db.js';
import { hashPassword } from './auth.js';
const DEMO_PASSWORD = 'Demo@12345';
function daysAgo(days) {
    return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}
async function insertClient(name, industry, city) {
    const id = crypto.randomUUID();
    await db.prepare(`
    INSERT INTO client_companies (id, name, industry, contact_person, contact_email, contact_phone, city, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
        id,
        name,
        industry,
        `${name} HR Team`,
        `hr@${name.toLowerCase().replace(/[^a-z]/g, '')}.example`,
        '+91 90000 00000',
        city
    );
    return id;
}
async function insertJob(clientId, title, city, languages, salary, description = '') {
    const id = crypto.randomUUID();
    await db.prepare(`
    INSERT INTO job_openings (id, client_id, title, department, city, required_languages, min_education, salary_range, description, positions_total, positions_filled, status)
    VALUES (?, ?, ?, 'Sales & Operations', ?, ?, 'Graduate', ?, ?, 25, 4, 'open')
  `).run(id, clientId, title, city, JSON.stringify(languages), salary, description);
    return id;
}
async function insertTeam(name, clientId, jobId, region) {
    const id = crypto.randomUUID();
    await db.prepare(`
    INSERT INTO teams (id, name, region, description, client_id, job_opening_id, daily_recruiter_quota, carryover_days, daily_target, is_active)
    VALUES (?, ?, ?, ?, ?, ?, 10, 2, 100, 1)
  `).run(id, name, region, `Recruitment team for ${name}`, clientId, jobId);
    return id;
}
async function insertUser(opts) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const noticeStartDate = daysAgo(opts.noticeElapsedDays || 0).slice(0, 10);
    await db.prepare(`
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
        noticeStartDate,
        now
    );
    return id;
}
async function insertLead(opts) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.prepare(`
    INSERT INTO candidate_leads (
      id, full_name, phone, normalized_phone, email, education, city, preferred_language,
      occupation, job_preference, region, consent_given, do_not_contact, status, slot,
      classification, rejection_reason, referred_by, team_id, client_id, assigned_to, job_opening_id,
      source_batch, lead_kind, is_shared_pool, origin_team_id, origin_client_id, pending_since, processed_at,
      batch_number, batch_unlocked, joined_company_at, assigned_at, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        'unclassified',
        opts.classification || 'unclassified',
        '',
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
async function insertHistory(leadId, status, remark) {
    await db.prepare(`
    INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by_name, changed_at)
    VALUES (?, ?, NULL, ?, ?, 'Demo Seeder', ?)
  `).run(crypto.randomUUID(), leadId, status, remark, new Date().toISOString());
}
export async function seedDemoData() {
    return withDatabaseContext(async () => {
    const count = Number((await db.prepare('SELECT COUNT(*) as cnt FROM profiles').get()).cnt || 0);
    if (count > 0) {
        await db.exec('BEGIN');
        try {
            let paytm = await db.prepare("SELECT id FROM client_companies WHERE name = 'Paytm'").get();
            if (!paytm) {
                const paytmId = await insertClient('Paytm', 'FinTech', 'Noida');
                paytm = { id: paytmId };
            }
            let paytmJob = await db.prepare('SELECT id FROM job_openings WHERE client_id = ? ORDER BY created_at LIMIT 1').get(paytm.id);
            if (!paytmJob) {
                const paytmJobId = await insertJob(
                    paytm.id,
                    'Paytm Field Sales Executive',
                    'Pan India',
                    ['Hindi', 'English'],
                    '₹28,000 - ₹45,000 CTC',
                    'Demo role for recruitment incentive testing.'
                );
                paytmJob = { id: paytmJobId };
            }
            let paytmTeam = await db.prepare("SELECT id FROM teams WHERE name = 'Paytm Sales Recruitment'").get();
            if (!paytmTeam) {
                const paytmTeamId = await insertTeam('Paytm Sales Recruitment', paytm.id, paytmJob.id, 'North & West India');
                paytmTeam = { id: paytmTeamId };
            }
            let rohan = await db.prepare("SELECT id, team_id FROM profiles WHERE email = 'rohan@neurotransformers.demo'").get();
            if (!rohan) {
                const rohanId = await insertUser({
                    name: 'Rohan Mehta',
                    email: 'rohan@neurotransformers.demo',
                    role: 'recruiter',
                    teamId: paytmTeam.id,
                    languages: ['Hindi', 'English'],
                    dailyTarget: 10,
                    noticeElapsedDays: 40,
                });
                rohan = { id: rohanId, team_id: paytmTeam.id };
            }
            await db.prepare(`
                UPDATE profiles
                SET password_hash = ?, team_id = ?, notice_period_days = 30, notice_start_date = ?,
                    pan_name = 'Rohan Mehta', pan_number = 'ABCDE1234F',
                    payout_method = 'bank', bank_name = 'HDFC Bank',
                    bank_branch = 'Andheri East', bank_account_name = 'Rohan Mehta',
                    bank_account_number = '50100123456789', bank_ifsc = 'HDFC0001234',
                    payout_verified = 1, razorpay_fund_account_id = 'fa_demo_rohan'
                WHERE id = ?
            `).run(hashPassword(DEMO_PASSWORD), paytmTeam.id, daysAgo(40).slice(0, 10), rohan.id);
            for (const milestone of [
                { name: '30-Day Joined Candidate', phone: '9876500504', joinedDays: 30, amount: 700, type: 'regular', source: '30-Day Retention Demo' },
                { name: '60-Day Joined Candidate', phone: '9876500503', joinedDays: 60, amount: 1000, type: 'self_referral', source: 'Retention Demo' },
            ]) {
                let lead = await db.prepare('SELECT id FROM candidate_leads WHERE source_batch = ?').get(milestone.source);
                if (!lead) {
                    const leadId = await insertLead({
                        name: milestone.name,
                        phone: milestone.phone,
                        language: 'Hindi',
                        city: 'Delhi',
                        teamId: paytmTeam.id,
                        clientId: paytm.id,
                        jobId: paytmJob.id,
                        assignedTo: rohan.id,
                        classification: 'interested',
                        status: 'Joined',
                        joinedCompanyAt: daysAgo(milestone.joinedDays),
                        batchNumber: 2,
                        batchUnlocked: false,
                        sourceBatch: milestone.source,
                    });
                    lead = { id: leadId };
                }
                const earning = await db.prepare(
                    'SELECT id FROM recruiter_earnings WHERE recruiter_id = ? AND lead_id = ?'
                ).get(rohan.id, lead.id);
                if (!earning) {
                    await db.prepare(`
                        INSERT INTO recruiter_earnings
                        (id, recruiter_id, lead_id, client_id, job_opening_id, incentive_type, amount,
                         candidate_joined_at, vesting_days_required, candidate_tenure_completed, status, notes)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'eligible', ?)
                    `).run(
                        crypto.randomUUID(),
                        rohan.id,
                        lead.id,
                        paytm.id,
                        paytmJob.id,
                        milestone.type,
                        milestone.amount,
                        daysAgo(milestone.joinedDays),
                        milestone.joinedDays,
                        `Demo candidate completed exactly ${milestone.joinedDays} days`
                    );
                }
            }
            await db.exec('COMMIT');
            return true;
        } catch (err) {
            await db.exec('ROLLBACK');
            throw err;
        }
    }
    await db.exec('BEGIN');
    try {
        const paytm = await insertClient('Paytm', 'FinTech', 'Noida');
        const bajaj = await insertClient('Bajaj Finance', 'Financial Services', 'Pune');
        const swiggy = await insertClient('Swiggy', 'Consumer Technology', 'Bengaluru');
        const paytmJob = await insertJob(
            paytm,
            'Paytm Field Sales Executive',
            'Pan India',
            ['Hindi', 'English'],
            '₹28,000 - ₹45,000 CTC',
            'Doorstep onboarding and merchant activation for Paytm payment products. Target: 15+ merchant signups per day. Work from assigned territory with weekly payouts.'
        );
        const bajajJob = await insertJob(
            bajaj,
            'Bajaj Relationship Manager',
            'Pune / Mumbai',
            ['Hindi', 'Marathi', 'Gujarati'],
            '₹32,000 - ₹52,000 CTC',
            'Manage existing loan customers, cross-sell Bajaj Finance products and ensure repayment discipline. Hybrid field role with quarterly incentives.'
        );
        const swiggyJob = await insertJob(
            swiggy,
            'Swiggy Market Operations Executive',
            'Bengaluru',
            ['English', 'Kannada', 'Telugu'],
            '₹24,000 - ₹38,000 CTC',
            'Coordinate restaurant onboarding, peak-hour delivery quality and rider availability for Swiggy dark stores.'
        );
        const paytmTeam = await insertTeam('Paytm Sales Recruitment', paytm, paytmJob, 'North & West India');
        const bajajTeam = await insertTeam('Bajaj Collections Recruitment', bajaj, bajajJob, 'West India');
        const swiggyTeam = await insertTeam('Swiggy Ops Recruitment', swiggy, swiggyJob, 'South India');
        const adminId = await insertUser(
            { name: 'Aarav Shah', email: 'admin@neurotransformers.demo', role: 'admin' }
        );
        const apalaId = await insertUser(
            { name: 'Apala Sharma', email: 'apala@neurotransformers.demo', role: 'team_lead', teamId: paytmTeam, languages: ['Hindi', 'English'] }
        );
        const vikramId = await insertUser(
            { name: 'Vikram Shah', email: 'vikram@neurotransformers.demo', role: 'team_lead', teamId: bajajTeam, languages: ['Hindi', 'Marathi', 'Gujarati'] }
        );
        const meeraId = await insertUser(
            { name: 'Meera Iyer', email: 'meera@neurotransformers.demo', role: 'team_lead', teamId: swiggyTeam, languages: ['English', 'Kannada'] }
        );
        const priyaId = await insertUser(
            { name: 'Priya Nair', email: 'priya@neurotransformers.demo', role: 'recruiter', teamId: paytmTeam, languages: ['Hindi', 'English', 'Tamil'], dailyTarget: 10 }
        );
        const rohanId = await insertUser(
            { name: 'Rohan Mehta', email: 'rohan@neurotransformers.demo', role: 'recruiter', teamId: paytmTeam, languages: ['Hindi', 'English'], dailyTarget: 10, noticeElapsedDays: 40 }
        );
        await db.prepare(`
            UPDATE profiles
            SET pan_name = 'Rohan Mehta', pan_number = 'ABCDE1234F',
                payout_method = 'bank', bank_name = 'HDFC Bank',
                bank_branch = 'Andheri East', bank_account_name = 'Rohan Mehta',
                bank_account_number = '50100123456789', bank_ifsc = 'HDFC0001234',
                payout_verified = 1, razorpay_fund_account_id = 'fa_demo_rohan'
            WHERE id = ?
        `).run(rohanId);
        const snehaId = await insertUser(
            { name: 'Sneha Kulkarni', email: 'sneha@neurotransformers.demo', role: 'recruiter', teamId: bajajTeam, languages: ['Marathi', 'Hindi', 'Gujarati'], dailyTarget: 10 }
        );
        const arjunId = await insertUser(
            { name: 'Arjun Reddy', email: 'arjun@neurotransformers.demo', role: 'recruiter', teamId: swiggyTeam, languages: ['Telugu', 'English', 'Kannada'], dailyTarget: 10 }
        );
        await db.prepare('UPDATE teams SET lead_id = ? WHERE id = ?').run(apalaId, paytmTeam);
        await db.prepare('UPDATE teams SET lead_id = ? WHERE id = ?').run(vikramId, bajajTeam);
        await db.prepare('UPDATE teams SET lead_id = ? WHERE id = ?').run(meeraId, swiggyTeam);
        await db.prepare('INSERT IGNORE INTO team_lead_assignments (team_id, lead_id) VALUES (?, ?), (?, ?), (?, ?)')
            .run(paytmTeam, apalaId, bajajTeam, vikramId, swiggyTeam, meeraId);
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

        for (const [idx, l] of leadNames.slice(0, 7).entries()) {
            const assignedTo = idx < 5 ? priyaId : rohanId;
            const id = await insertLead({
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
            await insertHistory(id, 'New Lead', 'Seeded assigned lead for freelancer workspace demo');
        }

        for (const [idx, l] of leadNames.slice(7, 12).entries()) {
            const id = await insertLead({
                name: l[0],
                phone: l[1],
                language: l[2],
                city: cities[idx + 7],
                teamId: paytmTeam,
                clientId: paytm,
                jobId: paytmJob,
                sourceBatch: 'Paytm Demo Batch B',
            });
            await insertHistory(id, 'New Lead', 'Seeded unassigned lead for TL distribution demo');
        }

        const bajajLeads = [
            ['Rahul Deshmukh', '9876500201', 'Marathi'],
            ['Meera Shah', '9876500202', 'Gujarati'],
            ['Nilesh Patil', '9876500203', 'Hindi'],
            ['Divya Nair', '9876500204', 'English'],
            ['Kunal Shah', '9876500205', 'Gujarati'],
            ['Pallavi Joshi', '9876500206', 'Marathi'],
        ];

        for (const [idx, l] of bajajLeads.entries()) {
            await insertLead({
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
        }

        const swiggyLeads = [
            ['Ravi Teja', '9876500301', 'Telugu'],
            ['Ananya Iyer', '9876500302', 'English'],
            ['Siddharth Rao', '9876500303', 'Kannada'],
            ['Nandini Reddy', '9876500304', 'Telugu'],
            ['Kiran Kumar', '9876500305', 'English'],
        ];

        for (const [idx, l] of swiggyLeads.entries()) {
            await insertLead({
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
        }

        // Shared pool candidates with call history and consent captured.
        const poolLeads = [
            ['Shared Pool Candidate - Hindi', '9876500401', 'Hindi', 'Lucknow'],
            ['Shared Pool Candidate - Marathi', '9876500402', 'Marathi', 'Pune'],
            ['Shared Pool Candidate - Tamil', '9876500403', 'Tamil', 'Chennai'],
        ];
        for (const [name, phone, lang, city] of poolLeads) {
            const id = await insertLead({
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
            await insertHistory(id, 'Shared Pool', 'Moved into shared pool after pending follow-up window');
        }
        // One self-referral already in the interested lane and one pending lead that automation can recycle.
        const referralId = await insertLead({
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
        await insertHistory(referralId, 'Interested', 'Personal referral submitted by Priya Nair');
        const stalePendingId = await insertLead({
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
        await insertHistory(
            stalePendingId,
            'Pending',
            'Candidate requested callback after two working days'
        );
        // Wallet demo records: 30-day and 60-day candidate vesting milestones.
        const thirtyDayLeadId = await insertLead({
            name: '30-Day Joined Candidate',
            phone: '9876500504',
            language: 'Hindi',
            city: 'Delhi',
            teamId: paytmTeam,
            clientId: paytm,
            jobId: paytmJob,
            assignedTo: rohanId,
            classification: 'interested',
            status: 'Joined',
            joinedCompanyAt: daysAgo(30),
            batchNumber: 2,
            batchUnlocked: false,
            sourceBatch: '30-Day Retention Demo',
        });
        await db.prepare(`
      INSERT INTO recruiter_earnings (id, recruiter_id, lead_id, client_id, job_opening_id, incentive_type, amount, candidate_joined_at, vesting_days_required, candidate_tenure_completed, status, notes)
      VALUES (?, ?, ?, ?, ?, 'regular', 700, ?, 30, 1, 'eligible', 'Demo candidate completed exactly 30 days')
    `).run(crypto.randomUUID(), rohanId, thirtyDayLeadId, paytm, paytmJob, daysAgo(30));
        const joinedLeadId = await insertLead({
            name: '60-Day Joined Candidate',
            phone: '9876500503',
            language: 'Hindi',
            city: 'Delhi',
            teamId: paytmTeam,
            clientId: paytm,
            jobId: paytmJob,
            assignedTo: rohanId,
            classification: 'interested',
            status: 'Joined',
            joinedCompanyAt: daysAgo(60),
            batchNumber: 2,
            batchUnlocked: false,
            sourceBatch: 'Retention Demo',
        });
        await db.prepare(`
      INSERT INTO recruiter_earnings (id, recruiter_id, lead_id, client_id, job_opening_id, incentive_type, amount, candidate_joined_at, vesting_days_required, candidate_tenure_completed, status, notes)
      VALUES (?, ?, ?, ?, ?, 'self_referral', 1000, ?, 60, 1, 'eligible', 'Demo referral completed 60-day retention')
    `).run(crypto.randomUUID(), rohanId, joinedLeadId, paytm, paytmJob, daysAgo(60));
        await db.prepare(`
      INSERT INTO audit_logs (id, actor_id, actor_name, actor_role, action, entity_type, entity_id, details)
      VALUES (?, ?, 'Demo Seeder', 'system', 'DEMO_DATA_SEEDED', 'portal', 'demo', ?)
    `).run(
            crypto.randomUUID(),
            adminId,
            JSON.stringify({ accounts: ['admin@neurotransformers.demo', 'apala@neurotransformers.demo', 'priya@neurotransformers.demo'] })
        );
        await db.exec('COMMIT');
        return true;
    }
    catch (err) {
        await db.exec('ROLLBACK');
        throw err;
    }
    });
}
