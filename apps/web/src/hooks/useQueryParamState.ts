import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export type QueryParamType = 'string' | 'enum' | 'date' | 'number';

export interface QueryParamSchema<T extends string = string> {
  type: QueryParamType;
  /** Allowed values for enum params; used to whitelist/sanitize crafted links. */
  allowed?: readonly T[];
  /** Default value used when the param is missing or invalid. */
  defaultValue?: T;
}

export type QueryParamSchemaMap = Record<string, QueryParamSchema>;

export type QueryParamValues<S extends QueryParamSchemaMap> = {
  [K in keyof S]: string;
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER_RE = /^-?\d+(\.\d+)?$/;

function sanitizeValue(raw: string | null, schema: QueryParamSchema): string {
  const fallback = schema.defaultValue ?? '';
  if (raw === null || raw === '') return fallback;

  switch (schema.type) {
    case 'enum': {
      if (schema.allowed && schema.allowed.length > 0) {
        return schema.allowed.includes(raw) ? raw : fallback;
      }
      return raw;
    }
    case 'date': {
      if (!ISO_DATE_RE.test(raw)) return fallback;
      const parsed = new Date(`${raw}T00:00:00Z`);
      if (Number.isNaN(parsed.getTime())) return fallback;
      return raw;
    }
    case 'number': {
      return NUMBER_RE.test(raw) ? raw : fallback;
    }
    case 'string':
    default:
      return raw;
  }
}

function readFromLocation<S extends QueryParamSchemaMap>(
  schema: S,
  search: string,
): QueryParamValues<S> {
  const params = new URLSearchParams(search);
  const result = {} as QueryParamValues<S>;
  (Object.keys(schema) as Array<keyof S>).forEach((key) => {
    const raw = params.get(String(key));
    result[key] = sanitizeValue(raw, schema[key]) as QueryParamValues<S>[typeof key];
  });
  return result;
}

function writeToLocation<S extends QueryParamSchemaMap>(
  schema: S,
  values: QueryParamValues<S>,
): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  (Object.keys(schema) as Array<keyof S>).forEach((key) => {
    const value = values[key];
    const fallback = schema[key].defaultValue ?? '';
    if (value === fallback || value === '') {
      params.delete(String(key));
    } else {
      params.set(String(key), value);
    }
  });
  const query = params.toString();
  const nextUrl = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
  window.history.replaceState(window.history.state, '', nextUrl);
}

export interface UseQueryParamStateResult<S extends QueryParamSchemaMap> {
  values: QueryParamValues<S>;
  setValue: <K extends keyof S>(key: K, value: QueryParamValues<S>[K]) => void;
  setValues: (patch: Partial<QueryParamValues<S>>) => void;
  reset: () => void;
  isDirty: boolean;
}

/**
 * Persists a validated subset of filter state to the URL query string.
 * Uses `history.replaceState` so keystrokes do not spam browser history.
 * All values are sanitized against the provided schema before being exposed
 * to UI state or API queries.
 */
export function useQueryParamState<S extends QueryParamSchemaMap>(
  schema: S,
): UseQueryParamStateResult<S> {
  const schemaRef = useRef(schema);
  schemaRef.current = schema;

  const [values, setValuesState] = useState<QueryParamValues<S>>(() =>
    readFromLocation(schema, typeof window === 'undefined' ? '' : window.location.search),
  );

  const defaults = useMemo(() => {
    const result = {} as QueryParamValues<S>;
    (Object.keys(schema) as Array<keyof S>).forEach((key) => {
      result[key] = (schema[key].defaultValue ?? '') as QueryParamValues<S>[typeof key];
    });
    return result;
  }, [schema]);

  const commit = useCallback((next: QueryParamValues<S>) => {
    setValuesState(next);
    writeToLocation(schemaRef.current, next);
  }, []);

  const setValue = useCallback(
    <K extends keyof S>(key: K, value: QueryParamValues<S>[K]) => {
      setValuesState((prev) => {
        const next = { ...prev, [key]: value };
        writeToLocation(schemaRef.current, next);
        return next;
      });
    },
    [],
  );

  const setValues = useCallback((patch: Partial<QueryParamValues<S>>) => {
    setValuesState((prev) => {
      const next = { ...prev, ...patch };
      writeToLocation(schemaRef.current, next);
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    commit({ ...defaults });
  }, [commit, defaults]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onPopState = () => {
      setValuesState(readFromLocation(schemaRef.current, window.location.search));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const isDirty = useMemo(() => {
    return (Object.keys(schema) as Array<keyof S>).some(
      (key) => values[key] !== defaults[key],
    );
  }, [schema, values, defaults]);

  return { values, setValue, setValues, reset, isDirty };
}

export default useQueryParamState;
