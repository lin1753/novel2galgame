import { X } from 'lucide-react'
import type { AttributionResult, FidelityReport, NarrativeParsingResult } from '@novel2gal/core'

export type DiagnosticTab = 'fidelity' | 'narrative' | 'attribution'

interface DiagnosticDrawerProps {
  diagTab: DiagnosticTab
  onTabChange: (tab: DiagnosticTab) => void
  fidelityReport?: FidelityReport | null
  narrativeResult?: NarrativeParsingResult | null
  attributionResult?: AttributionResult | null
  onClose: () => void
}

export function DiagnosticDrawer({
  diagTab,
  onTabChange,
  fidelityReport,
  narrativeResult,
  attributionResult,
  onClose,
}: DiagnosticDrawerProps) {
  return (
    <div className="absolute right-0 top-0 bottom-0 w-80 lg:w-96 bg-card border-l border-border shadow-2xl z-40 flex flex-col">
      <div className="px-4 py-3 border-b border-border flex items-center justify-between">
        <span className="text-sm font-semibold text-deep-purple">高级算法诊断</span>
        <button
          onClick={onClose}
          aria-label="关闭算法诊断抽屉"
          title="关闭"
          className="p-1 rounded-lg hover:bg-muted cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex border-b border-border px-2">
        {(['fidelity', 'narrative', 'attribution'] as const).map((t) => (
          <button
            key={t}
            onClick={() => onTabChange(t)}
            className={`px-3 py-2 text-xs border-b-2 transition-colors ${
              diagTab === t
                ? 'border-primary text-deep-purple font-semibold'
                : 'border-transparent text-muted-foreground'
            }`}
          >
            {t === 'fidelity' ? '忠实度审查' : t === 'narrative' ? '叙事解析' : '角色归因'}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-auto p-3 space-y-3 text-xs">
        {diagTab === 'fidelity' && (
          <div className="space-y-2">
            {fidelityReport ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-xl bg-muted/60 border border-border">
                    <div className="text-[10px] text-muted-foreground">忠实度审核状态</div>
                    <div className={`text-sm font-semibold ${fidelityReport.passed ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {fidelityReport.passed ? '通过' : '未通过'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-muted/60 border border-border">
                    <div className="text-[10px] text-muted-foreground">最高严重度 / 问题数</div>
                    <div className="text-sm font-semibold text-deep-purple">
                      {fidelityReport.severity} / {fidelityReport.issues?.length ?? 0} 项
                    </div>
                  </div>
                </div>
                {fidelityReport.issues && fidelityReport.issues.length > 0 && (
                  <ul className="space-y-1 text-[11px]">
                    {fidelityReport.issues.slice(0, 6).map((iss, idx) => (
                      <li key={idx} className="p-2 rounded-lg bg-rose-50/70 border border-rose-200 text-rose-900">
                        <span className="font-semibold">[{iss.severity}]</span> {iss.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground">当前场景暂无忠实度报告</p>
            )}
            <details className="rounded-xl border border-border bg-muted/30 p-2">
              <summary className="cursor-pointer font-medium text-deep-purple">展开原始 JSON 详情</summary>
              <pre className="mt-2 font-mono whitespace-pre-wrap break-words text-[11px]">
                {JSON.stringify(fidelityReport ?? { hint: '暂无忠实度报告' }, null, 2)}
              </pre>
            </details>
          </div>
        )}

        {diagTab === 'narrative' && (
          <div className="space-y-2">
            <div className="p-2.5 rounded-xl bg-muted/60 border border-border flex items-center justify-between">
              <span className="text-muted-foreground">本章叙事单元总数</span>
              <span className="font-semibold text-deep-purple">{narrativeResult?.units.length ?? 0}</span>
            </div>
            <details className="rounded-xl border border-border bg-muted/30 p-2">
              <summary className="cursor-pointer font-medium text-deep-purple">展开原始 JSON 详情</summary>
              <pre className="mt-2 font-mono whitespace-pre-wrap break-words text-[11px]">
                {JSON.stringify(narrativeResult ?? { hint: '暂无叙事解析数据' }, null, 2)}
              </pre>
            </details>
          </div>
        )}

        {diagTab === 'attribution' && (
          <div className="space-y-2">
            <div className="p-2.5 rounded-xl bg-muted/60 border border-border flex items-center justify-between">
              <span className="text-muted-foreground">本章角色数 / 归因单元</span>
              <span className="font-semibold text-deep-purple">
                {(attributionResult as any)?.characters?.length ?? 0} 角色 / {attributionResult?.units.length ?? 0} 单元
              </span>
            </div>
            <details className="rounded-xl border border-border bg-muted/30 p-2">
              <summary className="cursor-pointer font-medium text-deep-purple">展开原始 JSON 详情</summary>
              <pre className="mt-2 font-mono whitespace-pre-wrap break-words text-[11px]">
                {JSON.stringify(attributionResult ?? { hint: '暂无归因数据' }, null, 2)}
              </pre>
            </details>
          </div>
        )}
      </div>
    </div>
  )
}
