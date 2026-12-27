// Parent absence message. School name comes from configuration (SCHOOL_NAME).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatSchoolDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function buildAbsenceMessage({ studentName, standard, division, date, schoolName }) {
  return `Dear Parent, your child ${studentName}, Class ${standard}-${division}, has been marked absent on ${formatSchoolDate(date)}. ` +
    `Please contact the school if required. Regards, ${schoolName}.`;
}
