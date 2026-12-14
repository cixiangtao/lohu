import { Tabs, TabsContent, TabsList, TabsTrigger } from '@lohu/ui'

export default function TabsExample() {
  return (
    <div className="demo-stack">
      <Tabs defaultValue="friday">
        <TabsList aria-label="周末行程" activateOnFocus>
          <TabsTrigger value="friday">周五</TabsTrigger>
          <TabsTrigger value="saturday">周六</TabsTrigger>
          <TabsTrigger value="sunday">周日</TabsTrigger>
        </TabsList>
        <TabsContent value="friday">18:30 在车站集合，乘车前往湖区。</TabsContent>
        <TabsContent value="saturday">08:30 从北门出发，环湖徒步 8 公里。</TabsContent>
        <TabsContent value="sunday">14:00 在民宿门口集合，乘车返程。</TabsContent>
      </Tabs>
    </div>
  )
}
