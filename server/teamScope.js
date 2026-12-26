export function isJobAssignableToLeadTeam(job, team) {
    return (Boolean(team.is_active) &&
        ((Boolean(team.client_id) && team.client_id === job.client_id) ||
            team.job_opening_id === job.id));
}
export function isJobOpeningInLeadScope(job, teams) {
    return teams.some((team) => isJobAssignableToLeadTeam(job, team));
}
