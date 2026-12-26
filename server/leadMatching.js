function normalizedEducation(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/\+/g, ' plus ')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}
export function educationRank(value) {
    const education = normalizedEducation(value);
    if (!education)
        return null;
    if (/\b(any|open|no minimum|not required)\b/.test(education))
        return 0;
    if (/\b(phd|ph d|doctorate|doctoral)\b/.test(education))
        return 6;
    if (/\b(postgraduate|post graduate|masters|master|mba|m b a|m tech|mtech|m sc|msc|m com|mcom|m a)\b/.test(education))
        return 5;
    if (/\b(graduate|graduation|bachelor|b tech|btech|b e|be|b a|ba|b sc|bsc|b com|bcom|bba|bca|b pharm|bpharm|llb)\b/.test(education))
        return 4;
    if (/\b(diploma|polytechnic)\b/.test(education))
        return 3;
    if (/\b(12th|12 pass|class 12|class xii|xii|hsc|higher secondary|senior secondary|intermediate|10 2|10 plus 2)\b/.test(education))
        return 2;
    if (/\b(10th|10 pass|class 10|class x|ssc|matric|secondary)\b/.test(education))
        return 1;
    return null;
}
export function educationMeetsMinimum(candidateEducation, minimumEducation) {
    const minimumRank = educationRank(minimumEducation);
    if (minimumRank === null)
        return false;
    if (minimumRank === 0)
        return true;
    const candidateRank = educationRank(candidateEducation);
    return candidateRank !== null && candidateRank >= minimumRank;
}
export function candidateMeetsMinimumForPool(candidateEducation, minimumEducation, jobScoped) {
    if (!candidateEducation.trim() && jobScoped)
        return true;
    return educationMeetsMinimum(candidateEducation, minimumEducation);
}
export function filterCandidatesForJob(candidates, jobOpeningId) {
    return candidates.filter((candidate) => String(candidate.job_opening_id || '') === jobOpeningId);
}
