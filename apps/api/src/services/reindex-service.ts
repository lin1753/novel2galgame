import fs from "node:fs";
import path from "node:path";
import { createDatabase, readProjectState, writeProjectState, readChapterJson, readSceneJson } from "@novel2gal/storage";
import type { ProjectConfig, ProjectState, SegmentationResult } from "@novel2gal/core";

type StorageDatabase = ReturnType<typeof createDatabase>;

const DEFAULT_CONFIG: ProjectConfig = {
  fidelityMode: "standard",
  segmentationMode: "standard",
  visualStyleTemplate: "school-romance-anime",
  budgetMode: "balanced",
  autoRunVisualPrompt: true,
  autoRunConsistencyReview: true,
  defaultTextModel: "",
  language: "zh-CN",
};

export interface ReindexResult {
  projectsIndexed: number;
  chaptersIndexed: number;
  scenesIndexed: number;
  projectIds: string[];
}

function parseChapterIndex(chapterDirName: string, fallbackIndex: number): number {
  const m = chapterDirName.match(/_chapter_(\d+)$/);
  if (m) return Math.max(0, parseInt(m[1], 10) - 1);
  return fallbackIndex;
}

export function reindexProject(
  db: StorageDatabase,
  dataDir: string,
  projectId: string,
): { chaptersIndexed: number; scenesIndexed: number } {
  const projectDir = path.join(dataDir, "projects", projectId);
  if (!fs.existsSync(projectDir)) {
    throw new Error(`Project directory not found on disk: ${projectId}`);
  }

  const now = new Date().toISOString();
  let project = readProjectState(dataDir, projectId);
  if (!project) {
    project = {
      projectId,
      title: projectId,
      sourceFileName: fs.existsSync(path.join(projectDir, "raw", "novel.txt")) ? "novel.txt" : "",
      sourceFilePath: fs.existsSync(path.join(projectDir, "raw", "novel.txt"))
        ? path.join(projectDir, "raw", "novel.txt")
        : "",
      status: "created",
      config: DEFAULT_CONFIG,
      totalChapters: 0,
      readyChapters: 0,
      failedChapters: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  // Upsert parent project row first using ON CONFLICT UPDATE (never INSERT OR REPLACE,
  // which would DELETE+INSERT and trigger cascade/FK issues).
  db.prepare(
    `INSERT INTO projects (project_id, title, source_file_name, source_file_path, status, config_json,
       total_chapters, ready_chapters, failed_chapters, current_task_id, last_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET
       title = excluded.title,
       source_file_name = excluded.source_file_name,
       source_file_path = excluded.source_file_path,
       config_json = excluded.config_json,
       updated_at = excluded.updated_at`,
  ).run(
    project.projectId,
    project.title || projectId,
    project.sourceFileName || "",
    project.sourceFilePath || "",
    project.status || "created",
    JSON.stringify(project.config ?? DEFAULT_CONFIG),
    project.totalChapters ?? 0,
    project.readyChapters ?? 0,
    project.failedChapters ?? 0,
    project.createdAt || now,
    now,
  );

  // Build title map from normalized/structure.json if present
  const titleByIndex = new Map<number, string>();
  const structurePath = path.join(projectDir, "normalized", "structure.json");
  if (fs.existsSync(structurePath)) {
    try {
      const struct = JSON.parse(fs.readFileSync(structurePath, "utf-8"));
      for (const ch of struct.chapters ?? []) {
        if (typeof ch.index === "number" && typeof ch.title === "string") {
          titleByIndex.set(ch.index, ch.title);
        }
      }
    } catch {}
  }

  const chaptersDir = path.join(projectDir, "chapters");
  const sceneToChapter = new Map<string, { chapterId: string; sceneIndex: number }>();
  const scenesByChapter = new Map<string, string[]>();

  let chaptersIndexed = 0;
  let scenesIndexed = 0;

  if (fs.existsSync(chaptersDir)) {
    const chDirs = fs
      .readdirSync(chaptersDir)
      .filter((d) => fs.statSync(path.join(chaptersDir, d)).isDirectory())
      .sort();

    for (let i = 0; i < chDirs.length; i++) {
      const chapterId = chDirs[i];
      const chIndex = parseChapterIndex(chapterId, i);
      const chMeta = readChapterJson<{ title?: string; index?: number; status?: string }>(
        dataDir,
        projectId,
        chapterId,
        "chapter.json",
      );
      const segResult = readChapterJson<SegmentationResult>(
        dataDir,
        projectId,
        chapterId,
        "segmentation.json",
      );
      const parsingDone = fs.existsSync(path.join(chaptersDir, chapterId, "narrative_units.json")) ? 1 : 0;
      const attributionDone = fs.existsSync(path.join(chaptersDir, chapterId, "attributed_units.json")) ? 1 : 0;
      const segmentationDone = segResult ? 1 : 0;

      const chSceneIds: string[] = [];
      for (let sIdx = 0; sIdx < (segResult?.scenes?.length ?? 0); sIdx++) {
        const sc = segResult!.scenes[sIdx];
        if (!sc?.sceneId) continue;
        chSceneIds.push(sc.sceneId);
        sceneToChapter.set(sc.sceneId, {
          chapterId,
          sceneIndex: typeof sc.indexInChapter === "number" ? sc.indexInChapter : sIdx,
        });
      }
      scenesByChapter.set(chapterId, chSceneIds);

      const allScenesHaveScript =
        chSceneIds.length > 0 &&
        chSceneIds.every((sid) => fs.existsSync(path.join(projectDir, "scenes", sid, "vn_script.json")));

      const effectiveStatus = allScenesHaveScript
        ? "chapter_ready"
        : chMeta?.status === "chapter_ready"
          ? "chapter_ready"
          : parsingDone || attributionDone || segmentationDone
            ? "chapter_processing"
            : "raw";

      const resolvedTitle =
        chMeta?.title || titleByIndex.get(chIndex) || `第 ${chIndex + 1} 章`;

      db.prepare(
        `INSERT INTO chapters (chapter_id, project_id, chapter_index, title, status,
           scene_count, parsing_done, attribution_done, segmentation_done, mapping_done, review_done,
           current_task_id, last_error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)
         ON CONFLICT(chapter_id) DO UPDATE SET
           chapter_index = excluded.chapter_index,
           title = excluded.title,
           status = excluded.status,
           scene_count = excluded.scene_count,
           parsing_done = excluded.parsing_done,
           attribution_done = excluded.attribution_done,
           segmentation_done = excluded.segmentation_done,
           mapping_done = excluded.mapping_done,
           review_done = excluded.review_done,
           updated_at = excluded.updated_at`,
      ).run(
        chapterId,
        projectId,
        typeof chMeta?.index === "number" ? chMeta.index : chIndex,
        resolvedTitle,
        effectiveStatus,
        chSceneIds.length,
        parsingDone,
        attributionDone,
        segmentationDone,
        allScenesHaveScript ? 1 : 0,
        allScenesHaveScript ? 1 : 0,
        now,
        now,
      );
      chaptersIndexed++;
    }
  }

  const scenesDir = path.join(projectDir, "scenes");
  if (fs.existsSync(scenesDir)) {
    const scDirs = fs
      .readdirSync(scenesDir)
      .filter((d) => fs.statSync(path.join(scenesDir, d)).isDirectory())
      .sort();

    for (let i = 0; i < scDirs.length; i++) {
      const sceneId = scDirs[i];
      const script = readSceneJson<{ chapterId?: string }>(dataDir, projectId, sceneId, "vn_script.json");
      const scMeta = readSceneJson<{ chapterId?: string; indexInChapter?: number }>(
        dataDir,
        projectId,
        sceneId,
        "scene.json",
      );
      const fidelity = fs.existsSync(path.join(scenesDir, sceneId, "fidelity_report.json"));
      const visualPrompt = fs.existsSync(path.join(scenesDir, sceneId, "visual_prompt.json"));

      const mapped = sceneToChapter.get(sceneId);
      const chapterId = mapped?.chapterId ?? script?.chapterId ?? scMeta?.chapterId;
      if (!chapterId) continue;

      // Ensure chapter exists (even if only scenes folder remained)
      const chapterExists = db
        .prepare("SELECT 1 FROM chapters WHERE chapter_id = ?")
        .get(chapterId);
      if (!chapterExists) continue;

      const sceneIndex = mapped?.sceneIndex ?? scMeta?.indexInChapter ?? i;
      const hasScript = Boolean(script);
      const status = hasScript ? "ready" : "pending";

      db.prepare(
        `INSERT INTO scenes (scene_id, chapter_id, project_id, scene_index, status,
           mapping_status, review_status, visual_status, last_error, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
         ON CONFLICT(scene_id) DO UPDATE SET
           chapter_id = excluded.chapter_id,
           scene_index = excluded.scene_index,
           status = excluded.status,
           mapping_status = excluded.mapping_status,
           review_status = excluded.review_status,
           visual_status = excluded.visual_status,
           updated_at = excluded.updated_at`,
      ).run(
        sceneId,
        chapterId,
        projectId,
        sceneIndex,
        status,
        hasScript ? "done" : "pending",
        fidelity ? "done" : "pending",
        visualPrompt ? "done" : "pending",
        now,
      );
      scenesIndexed++;
    }
  }

  // Recount chapter statuses and project summary from disk-backed rows
  const readyCount = (
    db
      .prepare("SELECT COUNT(*) as c FROM chapters WHERE project_id = ? AND status = 'chapter_ready'")
      .get(projectId) as { c: number }
  ).c;
  const failedCount = (
    db
      .prepare("SELECT COUNT(*) as c FROM chapters WHERE project_id = ? AND status IN ('failed', 'crashed')")
      .get(projectId) as { c: number }
  ).c;

  let projectStatus: ProjectState["status"] = project.status;
  if (chaptersIndexed > 0) {
    if (readyCount === chaptersIndexed) {
      projectStatus = fs.existsSync(path.join(projectDir, "export")) ? "completed" : "preview_ready";
    } else if (readyCount > 0) {
      projectStatus = "chapter_partial_ready";
    } else {
      projectStatus = "structured";
    }
  } else if (fs.existsSync(path.join(projectDir, "raw", "novel.txt"))) {
    projectStatus = "created";
  }

  db.prepare(
    `UPDATE projects
     SET status = ?, total_chapters = ?, ready_chapters = ?, failed_chapters = ?, updated_at = ?
     WHERE project_id = ?`,
  ).run(projectStatus, chaptersIndexed, readyCount, failedCount, now, projectId);

  writeProjectState(dataDir, {
    ...project,
    status: projectStatus,
    totalChapters: chaptersIndexed,
    readyChapters: readyCount,
    failedChapters: failedCount,
    updatedAt: now,
  });

  return { chaptersIndexed, scenesIndexed };
}

export function reindexAllProjects(db: StorageDatabase, dataDir: string): ReindexResult {
  const projectsRoot = path.join(dataDir, "projects");
  if (!fs.existsSync(projectsRoot)) {
    return { projectsIndexed: 0, chaptersIndexed: 0, scenesIndexed: 0, projectIds: [] };
  }

  const dirs = fs
    .readdirSync(projectsRoot)
    .filter((d) => fs.statSync(path.join(projectsRoot, d)).isDirectory())
    .sort();

  let totalChapters = 0;
  let totalScenes = 0;
  const projectIds: string[] = [];

  for (const pid of dirs) {
    const res = reindexProject(db, dataDir, pid);
    projectIds.push(pid);
    totalChapters += res.chaptersIndexed;
    totalScenes += res.scenesIndexed;
  }

  return {
    projectsIndexed: projectIds.length,
    chaptersIndexed: totalChapters,
    scenesIndexed: totalScenes,
    projectIds,
  };
}
