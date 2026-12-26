import React, { useState } from 'react';
import { Download, WifiOff } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{ lang: 'en' | 'ar' }> = ({ lang }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const isAr = lang === 'ar';

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label={isAr ? 'تثبيت التطبيق' : 'Install App'}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#1B1B22] hover:bg-[#252530] border border-[#2E2E3A] text-[11px] font-medium text-[#D4D4DC] hover:text-[#B4FF39] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
      >
        <Download className="w-3 h-3 text-[#B4FF39]" aria-hidden="true" />
        {isAr ? 'تثبيت' : 'Install App'}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1B1B22] border border-[#2E2E3A] text-[11px] font-medium text-[#D4D4DC] whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isAr ? 'تثبيت iOS' : 'Install iOS'}
        </button>
        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
            <div className="w-full max-w-sm rounded-lg bg-[#121216] border border-[#2A2A34] p-5 space-y-3 shadow-2xl">
              <h3 className="text-[14px] font-semibold text-[#F4F4F6]">
                {isAr ? 'تثبيت KinoCut على iPhone / iPad' : 'Install KinoCut on iPhone / iPad'}
              </h3>
              <p className="text-[12px] text-[#9A9AA6] leading-relaxed">
                {isAr
                  ? '1. اضغط على زر المشاركة (Share) في شريط Safari.\n2. اختر "إضافة إلى الشاشة الرئيسية" (Add to Home Screen).'
                  : '1. Tap the Share button in Safari toolbar.\n2. Scroll down and tap Add to Home Screen.'}
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full py-1.5 rounded bg-[#B4FF39] text-[#0B0B0D] text-[12px] font-semibold cursor-pointer"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC<{ lang: 'en' | 'ar' }> = ({ lang }) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-md bg-amber-500/95 px-3 py-1.5 text-[11.5px] font-medium text-[#0B0B0D] shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
      <span>
        {lang === 'ar'
          ? 'وضع عدم الاتصال — يعمل التطبيق محلياً بالكامل'
          : 'Offline Mode — Running locally from cache'}
      </span>
    </div>
  );
};
