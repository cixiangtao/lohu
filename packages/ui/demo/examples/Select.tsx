import * as UI from '@lohu/ui'

const templates = { trip: '旅行计划', meals: '每周食谱', report: '项目周报', notes: '会议纪要' }

export default function SelectExample() {
  return (
    <div className="demo-stack">
      <UI.Select items={templates} defaultValue="trip" modal={false}>
        <UI.SelectTrigger aria-label="任务模板" className="w-full">
          <UI.SelectValue />
        </UI.SelectTrigger>
        <UI.SelectContent>
          <UI.SelectGroup>
            <UI.SelectLabel>生活</UI.SelectLabel>
            <UI.SelectItem value="trip">{templates.trip}</UI.SelectItem>
            <UI.SelectItem value="meals">{templates.meals}</UI.SelectItem>
          </UI.SelectGroup>
          <UI.SelectSeparator />
          <UI.SelectGroup>
            <UI.SelectLabel>工作</UI.SelectLabel>
            <UI.SelectItem value="report">{templates.report}</UI.SelectItem>
            <UI.SelectItem value="notes">{templates.notes}</UI.SelectItem>
          </UI.SelectGroup>
        </UI.SelectContent>
      </UI.Select>
    </div>
  )
}
