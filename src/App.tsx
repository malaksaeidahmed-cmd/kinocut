import React, { useCallback, useRef, useState } from 'react';
import { FolderKey, X } from 'lucide-react';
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
import { ProjectLauncher } from './components/ProjectLauncher';
import { ProjectManagerModal } from './components/ProjectManagerModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/PWAInstallButton';

const StudioShell: React.FC = () => {
  const {
    state,
    dispatch,
    isHydrating,
    showProjectLauncher,
    needsPermissionAssetIds,
    reauthorizeOfflineHandles,
  } = useEditor();
  const [monitorCanvas, setMonitorCanvas] = useState<HTMLCanvasElement | null>(null);
  const [renderTick, setRenderTick] = useState(0);
  const [lastFrameMs, setLastFrameMs] = useState(0);
  const [dismissedPermBanner, setDismissedPermBanner] = useState(false);
  const previewRef = useRef<PreviewMonitorHandle | null>(null);

  const workspaceRef = useRef(state.workspace);
  workspaceRef.current = state.workspace;

  const handleFrameRendered = useCallback((_canvas: HTMLCanvasElement, frameMs = 0) => {
    if (workspaceRef.current !== 'color') return;
    setLastFrameMs(frameMs);
    setRenderTick((t) => (t + 1) % 10000);
  }, []);

  const isAr = state.language === 'ar';

  // Clean zero-flash boot while IndexedDB restores last active project
  if (isHydrating) {
    return (
      <div className="h-screen w-screen bg-[#0B0B0D] text-[#8E8E9B] flex flex-col items-center justify-center gap-3 select-none">
        <div className="flex items-center gap-2.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-[#B4FF39]" aria-hidden="true" />
          <span className="text-[15px] font-bold tracking-tight text-[#F4F4F6]">
            KinoCut Studio
          </span>
        </div>
        <span className="text-[12px] text-[#7C7C8A]">
          Restoring studio workspace from IndexedDB...
        </span>
      </div>
    );
  }

  // Show clean Studio Project Launcher when zero saved projects exist
  if (showProjectLauncher) {
    return <ProjectLauncher />;
  }

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      data-workspace={state.workspace}
      className="h-screen w-screen bg-[#0B0B0D] text-[#F4F4F6] flex flex-col overflow-hidden"
    >
      <TopBar />
      <OfflineIndicator lang={state.language} />

      {/* Subtle FileSystemFileHandle Re-Authorization Banner (shown only if browser revoked local disk permission) */}
      {needsPermissionAssetIds.length > 0 && !dismissedPermBanner && (
        <div className="px-4 py-1.5 bg-[#1B1810] border-b border-amber-400/35 flex items-center justify-between gap-3 text-[11.5px]">
          <div className="flex items-center gap-2 text-[#E4DFD3]">
            <FolderKey className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>
              {isAr
                ? `يحتاج المتصفح لتأكيد إذن الوصول لـ ${needsPermissionAssetIds.length} ملف محلي بعد إعادة التشغيل.`
                : `Browser requires one-click permission to resume local disk streaming for ${needsPermissionAssetIds.length} media file(s).`}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="reconnect-local-media-btn"
              onClick={() => void reauthorizeOfflineHandles()}
              className="px-2.5 py-0.5 rounded bg-amber-400 text-[#0B0B0D] font-semibold text-[11px] cursor-pointer"
            >
              {isAr ? 'إعادة ربط الملفات المحلية' : 'Reconnect Local Media'}
            </button>
            <button
              type="button"
              onClick={() => setDismissedPermBanner(true)}
              aria-label="Dismiss permission banner"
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
              <ColorGrading
                monitorCanvas={monitorCanvas}
                renderTick={renderTick}
                lastFrameMs={lastFrameMs}
              />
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
      <ProjectManagerModal />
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
