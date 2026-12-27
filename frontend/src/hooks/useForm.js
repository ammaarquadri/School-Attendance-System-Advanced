import { useCallback, useState } from 'react';
import { getErrorMessage, getFieldErrors } from '../lib/errors.js';
import { hasErrors } from '../lib/validators.js';

/**
 * Small form helper: values, per-field errors, client validation, and mapping of server-side
 * validation errors back onto the fields. `submit` only calls `onSubmit` when validation passes.
 */
export function useForm(initial, validate) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const set = useCallback((name, value) => {
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((e) => (e[name] ? { ...e, [name]: '' } : e));
  }, []);
  const bind = (name) => ({ name, value: values[name] ?? '', error: errors[name], onChange: (e) => set(name, e.target ? e.target.value : e) });

  const submit = useCallback((onSubmit) => async (event) => {
    event?.preventDefault?.();
    setFormError('');
    const found = validate ? validate(values) : {};
    setErrors(found);
    if (hasErrors(found)) return;
    setSubmitting(true);
    try {
      await onSubmit(values);
    } catch (e) {
      const fields = getFieldErrors(e);
      if (Object.keys(fields).length) setErrors(fields);
      setFormError(getErrorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }, [validate, values]);

  const reset = useCallback((next = initial) => { setValues(next); setErrors({}); setFormError(''); }, [initial]);
  return { values, errors, formError, submitting, set, bind, submit, reset, setFormError };
}
