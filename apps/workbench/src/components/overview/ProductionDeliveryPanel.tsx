import { Link } from 'react-router'
import { AlertCircle, CheckCircle2, Download, Loader2, Package } from 'lucide-react'
import { MangaStamp } from '@/components/common/AcgMotifs'

interface ProductionDeliveryPanelProps {
  projectId: string
  totalChapters: number
  readyChapterCount: number
  totalAssetCount: number
  readyAssetCount: number
  missingAssetCount: number
  generatingAssets: boolean
  exportingRenpy: boolean
  exportOutput: { success: boolean; outputPath?: string; message: string } | null
  onGenerateAssets: () => void
  onExportRenpy: () => void
}

export function ProductionDeliveryPanel({
  projectId,
  totalChapters,
  readyChapterCount,
  totalAssetCount,
  readyAssetCount,
  missingAssetCount,
  generatingAssets,
  exportingRenpy,
  exportOutput,
  onGenerateAssets,
  onExportRenpy,
}: ProductionDeliveryPanelProps) {
  return (
    <div className="lg:col-span-5 card-manga p-5 flex flex-col justify-between gap-4">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[#1E243B]">单项补全与交付</h2>
            <p className="text-xs text-[#5C647D] mt-0.5">剧本微调或手动补图后，可随时单独重打包</p>
          </div>
          <MangaStamp tone="sakura">交付台</MangaStamp>
        </div>

        {/* Card A: Art Asset Completion */}
        <div className="rounded-xl border border-[#D9DFEC] bg-[#FAF9F5] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#1E243B] flex items-center gap-1.5">
              <Package className="w-3.5 h-3.5 text-[#2575FC]" />
              美术资产补全
            </span>
            <Link
              to={`/projects/${projectId}/art`}
              className="text-[11px] font-semibold text-[#2575FC] hover:underline"
            >
              进入工坊 →
            </Link>
          </div>
          <p className="text-[11px] text-[#5C647D]">
            {totalAssetCount > 0
              ? `已就绪 ${readyAssetCount} / ${totalAssetCount} 项，待补全 ${missingAssetCount} 项立绘或背景`
              : '完成章节导演或 Pass 0 建档后，可在此一键补全所有缺失图像'}
          </p>
          <button
            onClick={onGenerateAssets}
            disabled={generatingAssets}
            className="btn-manga-outline w-full justify-center px-4 py-2 text-xs"
          >
            {generatingAssets ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                云端生图补全中...
              </>
            ) : (
              <>
                <Package className="w-3.5 h-3.5 text-[#2575FC]" />
                补全生成缺失图像
              </>
            )}
          </button>
        </div>

        {/* Card B: Ren'Py Project Export */}
        <div className="rounded-xl border border-[#D9DFEC] bg-[#FAF9F5] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#1E243B] flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5 text-[#E84C88]" />
              Ren&apos;Py 工程导出
            </span>
            <Link
              to={`/projects/${projectId}/preview`}
              className="text-[11px] font-semibold text-[#2575FC] hover:underline"
            >
              剧院试玩 →
            </Link>
          </div>
          <p className="text-[11px] text-[#5C647D]">
            {readyChapterCount > 0
              ? `当前有 ${readyChapterCount} / ${totalChapters} 章脚本已就绪，可直接打包可玩工程`
              : '至少完成 1 章剧本导演转译后即可打包导出'}
          </p>
          <button
            onClick={onExportRenpy}
            disabled={exportingRenpy || readyChapterCount === 0}
            title={readyChapterCount === 0 ? '请先完成至少 1 章剧本导演后再导出工程' : "导出可运行的 Ren'Py 工程"}
            className="btn-manga-ink w-full justify-center px-4 py-2 text-xs"
          >
            {exportingRenpy ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                正在打包工程...
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5" />
                导出 Ren&apos;Py 工程
              </>
            )}
          </button>
        </div>
      </div>

      {exportOutput && (
        <div
          className={`p-3 rounded-xl border text-xs ${
            exportOutput.success
              ? 'border-emerald-300 bg-emerald-50/75 text-emerald-900'
              : 'border-rose-300 bg-rose-50/75 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-1.5 font-semibold">
            {exportOutput.success ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 text-rose-700" />
            )}
            <span>{exportOutput.message}</span>
          </div>
          {exportOutput.outputPath && (
            <p className="text-[11px] text-[#5C647D] mt-1 font-mono break-all">
              {exportOutput.outputPath}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
