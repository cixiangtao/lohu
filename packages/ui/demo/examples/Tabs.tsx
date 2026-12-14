import { Tabs, TabsContent, TabsList, TabsTrigger } from '#components/tabs'

export default function TabsExample() {
  return (
    <div className="demo-stack">
      {(['default', 'line'] as const).map((variant) => (
        <Tabs key={variant} defaultValue="overview">
          <span className="demo-caption">{variant}</span>
          <TabsList aria-label={variant} variant={variant} activateOnFocus>
            <TabsTrigger value="overview">概览</TabsTrigger>
            <TabsTrigger value="details">详情</TabsTrigger>
            <TabsTrigger value="disabled" disabled>
              禁用
            </TabsTrigger>
          </TabsList>
          <TabsContent value="overview">概览内容</TabsContent>
          <TabsContent value="details">详细内容</TabsContent>
        </Tabs>
      ))}
    </div>
  )
}
