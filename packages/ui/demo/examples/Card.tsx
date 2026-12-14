import { useState } from 'react'
import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@lohu/ui'

export default function CardExample() {
  const [subscribed, setSubscribed] = useState(false)
  return (
    <div className="demo-stack">
      <Card>
        <CardHeader>
          <CardTitle>项目周报</CardTitle>
          <CardDescription>每周五下午 5 点汇总本周进展和下周计划。</CardDescription>
        </CardHeader>
        <CardContent aria-live="polite">{subscribed ? '已订阅' : '未订阅'}</CardContent>
        <CardFooter>
          <Button onClick={() => setSubscribed(!subscribed)}>{subscribed ? '取消订阅' : '订阅周报'}</Button>
        </CardFooter>
      </Card>
    </div>
  )
}
