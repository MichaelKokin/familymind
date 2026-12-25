/** Cases created through a start link carry this prefix. Shared by the server and the browser:
 * such a space has no operator dossier or report, and its owner never issues start links. */
export const START_CASE_PREFIX = "family-";
export const isStartCase = (caseId: string) => caseId.startsWith(START_CASE_PREFIX);
