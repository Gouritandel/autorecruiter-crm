function normalize(value) {
    return value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
}
export function recruiterMatchesJob(recruiter, job) {
    const requiredLanguages = job.required_languages.map(normalize).filter(Boolean);
    if (requiredLanguages.length === 0)
        return true;
    const recruiterLanguages = recruiter.languages.map(normalize).filter(Boolean);
    return recruiterLanguages.some((language) => requiredLanguages.includes(language));
}
