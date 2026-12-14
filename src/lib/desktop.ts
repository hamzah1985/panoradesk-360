import { Project } from '../types';
import type { z } from 'zod';

type Tools = typeof import('../../electron/mcp-tools.cjs');
type Catalog = Tools['reads'] & Tools['edits'];
export type McpCommand = {
  [K in keyof Catalog]: { id: string; name: K; args: z.infer<Extract<Catalog[K][number], z.ZodType>>; revision: number }
}[keyof Catalog];
export type McpStatus = { enabled: boolean; allowEdits: boolean; revision: number; url: string; error: string };

type SceneImport = {
  name: string;
  image: string;
  thumbnail: string;
  sourcePath?: string;
};

type SceneImportResult = {
  projectPath: string;
  scenes: SceneImport[];
};

type SceneReplaceResult = {
  projectPath: string;
  image: string;
  thumbnail: string;
  sourcePath: string;
};

type AssetUploadResult = {
  projectPath: string;
  path: string;
};

export type SceneImportProgress = {
  stage: 'start' | 'processing' | 'done';
  total: number;
  current: number;
  currentFile: string | null;
};

export type ExportOptions = {
  includeBranding: boolean;
  includeFloorPlan: boolean;
  includeGallery: boolean;
  template: 'minimal' | 'luxury' | 'construction';
  imageOptimization: 'none' | 'balanced' | 'aggressive';
  showLoadingScreen: boolean;
  zipOutput: boolean;
  iframe: {
    width: string;
    height: string;
    allowFullscreen: boolean;
  };
};

export function buildExportOptionsFromProject(project: Project): ExportOptions {
  return {
    includeBranding: project?.exportSettings?.includeBranding ?? false,
    includeFloorPlan: project?.exportSettings?.showFloorPlan ?? false,
    includeGallery: project?.exportSettings?.showGallery ?? true,
    template: project?.exportSettings?.exportTemplate ?? 'minimal',
    imageOptimization: project?.exportSettings?.imageOptimization ?? 'balanced',
    showLoadingScreen: project?.exportSettings?.showLoadingScreen ?? false,
    zipOutput: true,
    iframe: { width: '100%', height: '720', allowFullscreen: true },
  };
}

export type ExportResult = {
  canceled: boolean;
  exportDir?: string;
  zipPath?: string;
  iframeCode?: string;
  notes?: string;
};

export type ProjectHealthResult = {
  ok: boolean;
  issues: string[];
  warnings: string[];
};

export interface DesktopApi {
  mcpFiles: (id: string, project: Project, options?: ExportOptions) =>
    Promise<SceneImportResult | SceneReplaceResult | AssetUploadResult | ExportResult | null>;
  mcpSettings: (action: 'status' | 'configure' | 'rotate' | 'copy-config' | 'copy-token',
    options?: Pick<McpStatus, 'enabled' | 'allowEdits'>) => Promise<McpStatus>;
  onMcpCommand: (handler: (command: McpCommand) => Promise<unknown>) => () => void;
  listProjects: () => Promise<Project[]>;
  deleteProject: (projectId: string, projectPath?: string) => Promise<boolean>;
  saveProject: (project: Project) => Promise<Project>;
  openProjectDialog: () => Promise<Project | null>;
  openProjectFile: (filePath: string) => Promise<Project | null>;
  getPathForFile?: (file: File) => string;
  pickProjectDirectory: () => Promise<string | null>;
  importSceneImages: (project: Project, files?: File[]) => Promise<SceneImportResult>;
  onSceneImportProgress: (callback: (progress: SceneImportProgress) => void) => () => void;
  replaceSceneImage: (project: Project, startPath?: string) => Promise<SceneReplaceResult | null>;
  reloadSceneImage: (project: Project, sourcePath: string | undefined, hint: { name: string; dirs: string[] }) => Promise<({ missing: true } | ({ missing: false } & SceneReplaceResult)) | null>;
  uploadLogo: (project: Project) => Promise<AssetUploadResult | null>;
  uploadFloorPlan: (project: Project) => Promise<AssetUploadResult | null>;
  checkProjectHealth: (project: Project, options?: Partial<ExportOptions>) => Promise<ProjectHealthResult>;
  exportWebProject: (project: Project, options: ExportOptions) => Promise<ExportResult>;
  previewWebExport: (project: Project, options: ExportOptions) => Promise<{ url: string; exportDir: string }>;
  getInlinePreviewUrl: (project: Project, options: ExportOptions) => Promise<{ url: string }>;
  releaseInlinePreview?: () => Promise<boolean>;
  openPathInFileManager: (targetPath: string) => Promise<boolean>;
  deleteFile: (projectPath: string, relPath: string) => Promise<boolean>;
  onFlushBeforeClose?: (callback: (requestId: string) => void | Promise<void>) => () => void;
  confirmClose?: (requestId: string) => Promise<boolean>;
  cancelClose?: (requestId: string) => Promise<boolean>;
  getDeployPath: () => Promise<string | null>;
  deployToWebsite: (project: Project, options: ExportOptions) => Promise<{ canceled: boolean; exportDir?: string; tourId?: string; tourPath?: string; pageFile?: string; notes?: string }>;
  getMenuBarVisible: () => Promise<boolean>;
  setMenuBarVisible: (visible: boolean) => Promise<boolean>;
  toggleMenuBarVisible: () => Promise<boolean>;
}

export function getDesktopApi(): DesktopApi | null {
  if (typeof window === 'undefined') return null;
  return window.electronAPI ?? null;
}
