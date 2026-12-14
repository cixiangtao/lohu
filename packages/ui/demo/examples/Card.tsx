import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#components/card'

export default function CardExample() {
  return (
    <div className="demo-stack">
      {(['default', 'sm'] as const).map((size) => (
        <Card key={size} size={size}>
          <CardHeader>
            <CardTitle>{size === 'sm' ? '紧凑卡片' : '默认卡片'}</CardTitle>
            <CardDescription>size="{size}"</CardDescription>
          </CardHeader>
          <CardContent>卡片正文</CardContent>
        </Card>
      ))}
    </div>
  )
}
