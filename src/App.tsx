import React, { useCallback, useEffect, useRef, useState } from 'react';
import { History, X } from 'lucide-react';
import { EditorProvider, useEditor } from './store/editorStore';
import { TopBar } from './components/TopBar';
import { MediaBin } from './components/MediaBin/MediaBin';
import { PreviewMonitor, type PreviewMonitorHandle } from './components/PreviewMonitor/PreviewMonitor';
import { Inspector } from './components/Inspector/Inspector';
import { Timeline } from './components/Timeline/Timeline';
import { ColorGrading } from './components/ColorGrading/ColorGrading';
import { AudioVFXPanel } from './components/AudioVFX/AudioVFXPanel';
import { ExportPanel } from './components/Export/ExportPanel';
import { ReviewPanel } from './components/ReviewPanel';
import { GraphEditorDrawer } from './components/GraphEditorDrawer';
import { ShortcutsModal } from './components/ShortcutsModal';
import { CommandPalette } from './components/CommandPalette';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/PWAInstallButton';
import { loadSavedSession, type SavedSessionPayload } from './utils/autoSave';

const StudioShell: React.FC = () => {
  const { state, dispatch } = useEditor();
  const [monitorCanvas, setMonitorCanvas] = useState<HTMLCanvasElement | null>(null);
  const [renderTick, setRenderTick] = useState(0);
  const [savedBanner, setSavedBanner] = useState<SavedSessionPayload | null>(null);
  const previewRef = useRef<PreviewMonitorHandle | null>(null);

  useEffect(() => {
    const found = loadSavedSession();
    if (found && found.clips.length > 0) {
      setSavedBanner(found);
    }
  }, []);

  const handleFrameRendered = useCallback(() => {
    setRenderTick((t) => (t + 1) % 10000);
  }, []);

  const isAr = state.language === 'ar';

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      data-workspace={state.workspace}
      className="h-screen w-screen bg-[#0B0B0D] text-[#F4F4F6] flex flex-col overflow-hidden"
    >
      <TopBar />
      <OfflineIndicator lang={state.language} />

      {/* Non-intrusive Auto-Save Restore Session Banner */}
      {savedBanner && (
        <div className="px-4 py-1.5 bg-[#192014] border-b border-[#B4FF39]/35 flex items-center justify-between gap-3 text-[11.5px]">
          <div className="flex items-center gap-2 text-[#D4D4DC]">
            <History className="w-3.5 h-3.5 text-[#B4FF39] shrink-0" />
            <span>
              {isAr
                ? `تم العثور على جلسة محفوظة تلقائياً (${savedBanner.projectName})`
                : `Auto-saved session found (${savedBanner.projectName} · ${new Date(savedBanner.savedAt).toLocaleTimeString()})`}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                dispatch({ type: 'RESTORE_AUTOSAVE', payload: savedBanner });
                setSavedBanner(null);
              }}
              className="px-2.5 py-0.5 rounded bg-[#B4FF39] text-[#0B0B0D] font-semibold text-[11px] cursor-pointer"
            >
              {isAr ? 'استعادة الجلسة' : 'Restore Session'}
            </button>
            <button
              type="button"
              onClick={() => setSavedBanner(null)}
              aria-label="Dismiss restore banner"
              className="p-0.5 rounded text-[#8E8E9B] hover:text-[#F4F4F6] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Switchable Docked Workspaces */}
      <main className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {state.workspace === 'edit' && (
          <>
            <div className="flex-1 flex min-h-0 overflow-hidden">
              <MediaBin />
              <ErrorBoundary sectionName="Preview Monitor">
                <PreviewMonitor
                  ref={previewRef}
                  onCanvasReady={setMonitorCanvas}
                  onFrameRendered={handleFrameRendered}
                />
              </ErrorBoundary>
              <Inspector />
            </div>
            <GraphEditorDrawer />
            <ErrorBoundary sectionName="Timeline">
              <Timeline />
            </ErrorBoundary>
          </>
        )}

        {state.workspace === 'color' && (
          <>
            <div className="flex-1 flex min-h-0 overflow-hidden">
              <ErrorBoundary sectionName="Preview Monitor">
                <PreviewMonitor
                  ref={previewRef}
                  onCanvasReady={setMonitorCanvas}
                  onFrameRendered={handleFrameRendered}
                />
              </ErrorBoundary>
              <ColorGrading monitorCanvas={monitorCanvas} renderTick={renderTick} />
            </div>
            <GraphEditorDrawer />
            <ErrorBoundary sectionName="Timeline">
              <Timeline compact />
            </ErrorBoundary>
          </>
        )}

        {state.workspace === 'audio-vfx' && (
          <>
            <div className="flex-1 flex min-h-0 overflow-hidden">
              <ErrorBoundary sectionName="Preview Monitor">
                <PreviewMonitor
                  ref={previewRef}
                  onCanvasReady={setMonitorCanvas}
                  onFrameRendered={handleFrameRendered}
                />
              </ErrorBoundary>
              <AudioVFXPanel />
            </div>
            <GraphEditorDrawer />
            <ErrorBoundary sectionName="Timeline">
              <Timeline compact />
            </ErrorBoundary>
          </>
        )}

        {state.workspace === 'review' && (
          <>
            <div className="flex-1 flex min-h-0 overflow-hidden">
              <ErrorBoundary sectionName="Preview Monitor">
                <PreviewMonitor
                  ref={previewRef}
                  onCanvasReady={setMonitorCanvas}
                  onFrameRendered={handleFrameRendered}
                />
              </ErrorBoundary>
              <ReviewPanel
                onCaptureAnnotation={() => previewRef.current?.captureAnnotation()}
                onClearAnnotation={() => previewRef.current?.clearAnnotation()}
              />
            </div>
            <ErrorBoundary sectionName="Timeline">
              <Timeline compact />
            </ErrorBoundary>
          </>
        )}

        {state.workspace === 'export' && <ExportPanel />}
      </main>

      {/* Modals & Overlays */}
      {state.exportModalOpen && (
        <ExportPanel
          isModal
          onClose={() => dispatch({ type: 'SET_EXPORT_MODAL', open: false })}
        />
      )}
      <ShortcutsModal />
      <CommandPalette />

      {/* Subtle Action Feedback Toast */}
      {state.toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded-md bg-[#191922] border border-[#B4FF39]/45 text-[12px] font-medium text-[#F4F4F6] shadow-lg pointer-events-none"
        >
          {state.toastMessage}
        </div>
      )}
    </div>
  );
};

export default function App() {
  return (
    <EditorProvider>
      <StudioShell />
    </EditorProvider>
  );
}
