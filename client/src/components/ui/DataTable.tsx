import React, { useId, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';

export interface DataColumn<T> {
  key: string;
  header: string;
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  align?: 'left' | 'right';
  render: (row: T) => React.ReactNode;
  rowHeader?: boolean;
}

interface DataTableProps<T> {
  caption: string;
  columns: DataColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  emptyState?: React.ReactNode;
  onSortServer?: (key: string, direction: 'ascending' | 'descending') => void;
  sortKey?: string;
  sortDirection?: 'ascending' | 'descending';
}

export function DataTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  loading = false,
  emptyState,
  onSortServer,
  sortKey: controlledKey,
  sortDirection: controlledDir,
}: DataTableProps<T>) {
  const captionId = useId();
  const [localSort, setLocalSort] = useState<{
    key: string;
    direction: 'ascending' | 'descending';
  } | null>(null);
  const [announcement, setAnnouncement] = useState('');

  const activeKey = controlledKey ?? localSort?.key;
  const activeDir = controlledDir ?? localSort?.direction ?? 'ascending';

  const collator = useMemo(
    () => new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }),
    []
  );

  const sortedRows = useMemo(() => {
    if (onSortServer || !localSort) return rows;
    const col = columns.find((c) => c.key === localSort.key);
    if (!col || !col.sortValue) return rows;
    const factor = localSort.direction === 'ascending' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = col.sortValue!(a);
      const bv = col.sortValue!(b);
      if (typeof av === 'number' && typeof bv === 'number') {
        return factor * (av - bv);
      }
      return factor * collator.compare(String(av), String(bv));
    });
  }, [rows, columns, localSort, onSortServer, collator]);

  const handleSort = (col: DataColumn<T>) => {
    const nextDir: 'ascending' | 'descending' =
      activeKey === col.key && activeDir === 'ascending' ? 'descending' : 'ascending';

    if (onSortServer) {
      onSortServer(col.key, nextDir);
    } else {
      setLocalSort({ key: col.key, direction: nextDir });
    }
    setAnnouncement(`Sorted by ${col.header}, ${nextDir}, ${rows.length} rows`);
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        Loading records…
      </div>
    );
  }

  if (rows.length === 0 && emptyState) {
    return <>{emptyState}</>;
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
      <div
        tabIndex={0}
        role="region"
        aria-labelledby={captionId}
        className="table-wrapper rounded-xl"
      >
        <table className="w-full min-w-[680px] border-collapse text-left text-sm">
          <caption id={captionId} className="sr-only">
            {caption}
          </caption>
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
            <tr>
              {columns.map((col) => {
                const isSorted = activeKey === col.key;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={isSorted ? activeDir : undefined}
                    className={`${col.sortable ? 'p-0' : 'px-4 py-3'} ${
                      col.align === 'right' ? 'text-right' : 'text-left'
                    }`}
                  >
                    {col.sortable ? (
                      <button
                        type="button"
                        aria-description="Sortable"
                        onClick={() => handleSort(col)}
                        className={`flex min-h-10 w-full items-center gap-1.5 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-100 ${
                          col.align === 'right' ? 'justify-end' : 'justify-start'
                        }`}
                      >
                        <span>{col.header}</span>
                        {isSorted ? (
                          activeDir === 'ascending' ? (
                            <ArrowUp className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                          ) : (
                            <ArrowDown className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                          )
                        ) : (
                          <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {sortedRows.map((row) => (
              <tr key={rowKey(row)} className="hover:bg-slate-50/80">
                {columns.map((col) =>
                  col.rowHeader ? (
                    <th
                      key={col.key}
                      scope="row"
                      className="px-4 py-3 font-medium text-slate-900"
                    >
                      {col.render(row)}
                    </th>
                  ) : (
                    <td
                      key={col.key}
                      className={`px-4 py-3 text-slate-700 ${
                        col.align === 'right' ? 'text-right tabular-nums' : ''
                      }`}
                    >
                      {col.render(row)}
                    </td>
                  )
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

