const loadExcelUtils = () => import('./excelUtils.js');

export async function extractAndCleanCandidateFile(file) {
    const { extractAndCleanCandidateFile: extract } = await loadExcelUtils();
    return extract(file);
}

export async function extractClientFeedbackFile(file) {
    const { extractClientFeedbackFile: extract } = await loadExcelUtils();
    return extract(file);
}

export async function downloadBlankCandidateTemplate() {
    const { downloadBlankCandidateTemplate: download } = await loadExcelUtils();
    return download();
}

export async function exportTeamLeadsExcel(leads) {
    const { exportTeamLeadsExcel: exportLeads } = await loadExcelUtils();
    return exportLeads(leads);
}

export async function exportAdminRecruitmentExcel(params) {
    const { exportAdminRecruitmentExcel: exportReport } = await loadExcelUtils();
    return exportReport(params);
}
