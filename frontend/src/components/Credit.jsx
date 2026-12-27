// The "Created by M.A.Q." credit. One shared component, rendered by the app layout (every signed-in page) and the login page.
export const CREDIT_URL = 'https://www.linkedin.com/in/ammaarquadri/';

export function Credit({ tone = 'light', className = '' }) {
  const text = tone === 'dark' ? 'text-indigo-200' : 'text-slate-500';
  const link = tone === 'dark' ? 'text-white hover:text-indigo-100' : 'text-slate-700 hover:text-indigo-700';
  return (
    <footer data-testid="credit" className={`px-4 py-5 text-center text-xs ${text} ${className}`}>
      Created by{' '}
      <a href={CREDIT_URL} target="_blank" rel="noopener noreferrer" aria-label="Created by M.A.Q. (opens LinkedIn in a new tab)"
        className={`font-semibold underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 ${link}`}>
        M.A.Q.
      </a>
    </footer>
  );
}
