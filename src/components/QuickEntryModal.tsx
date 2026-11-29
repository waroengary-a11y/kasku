"use client";

import { useEffect } from "react";
import { X } from "lucide-react";

export function QuickEntryModal({
  children,
  onClose,
}: {
  children: React.ReactNode;
  onClose: () => void;
}) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-slate-950/50 p-2 pt-3 backdrop-blur-sm sm:p-5 sm:pt-6"
      role="dialog"
      aria-modal="true"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-6xl rounded-2xl bg-slate-50 p-3 shadow-2xl sm:p-6">
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup formulir"
          className="absolute right-3 top-3 z-10 rounded-full border border-slate-200 bg-white p-2 text-slate-500 shadow-sm hover:bg-slate-100 sm:right-5 sm:top-5"
        >
          <X size={18} />
        </button>
        {children}
      </div>
    </div>
  );
}
