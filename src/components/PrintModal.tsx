import { Printer, X } from 'lucide-react';
import type { ReactNode } from 'react';

interface PrintModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  businessName?: string | null;
  docNumber?: string;
  docDate?: string;
  children: ReactNode;
}

export default function PrintModal({
  open,
  onClose,
  title,
  businessName,
  docNumber,
  docDate,
  children,
}: PrintModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 print:static print:bg-white print:p-0">
      <div className="print-only-container bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden print:max-h-none print:border-0">
        <div className="no-print px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">{title}</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / Save PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 sm:p-8 space-y-6 bg-white text-slate-900 print:overflow-visible print:p-0">
          <div className="border-b-2 border-slate-900 pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <div className="text-lg font-bold tracking-tight text-slate-900">
                {businessName || 'ICE & COLD STORE PRO'}
              </div>
              <div className="text-xs text-slate-600">{title}</div>
            </div>
            <div className="text-right font-mono text-xs text-slate-700 tabular-nums">
              {docNumber && <div>Ref: {docNumber}</div>}
              {docDate && <div>Date: {docDate}</div>}
            </div>
          </div>

          <div>{children}</div>

          <div className="pt-8 grid grid-cols-2 gap-12 text-xs text-slate-600">
            <div className="border-t border-slate-400 pt-2">Prepared By</div>
            <div className="border-t border-slate-400 pt-2 text-right">Authorized Signature</div>
          </div>
        </div>
      </div>
    </div>
  );
}
