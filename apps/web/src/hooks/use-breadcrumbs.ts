import { useMemo } from 'react';
import { useLocation } from 'react-router';

import type { ICrumb } from '@/lib/types';

interface IMapping {
  label: string;
  isLoading?: boolean;
  onLabelChange?: (label: string) => void;
  pathname?: string;
}

export const useBreadcrumbs = (mappings: IMapping[]) => {
  const { pathname } = useLocation();

  const crumbs: ICrumb[] = useMemo(() => {
    const path = pathname.split('/').filter(Boolean);

    return mappings.map((mapping, index) => ({
      label: mapping.label,
      isLoading: mapping.isLoading,
      onLabelChange: mapping.onLabelChange,
      pathname:
        mapping.pathname ??
        (index === mappings.length - 1
          ? `/${path.join('/')}`
          : `/${path.slice(0, index + 1).join('/')}`),
    }));
  }, [pathname, mappings]);

  return crumbs;
};
