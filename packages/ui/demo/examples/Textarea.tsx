import { useId, useState } from 'react'
import { Field, FieldLabel, Textarea } from '@lohu/ui'

export default function TextareaExample() {
  const id = useId()
  const [notes, setNotes] = useState('周六早上八点集合。\n记得带水和午餐。')
  const limit = 120

  return (
    <div className="demo-stack">
      <Field>
        <FieldLabel htmlFor={id}>行程备注</FieldLabel>
        <Textarea
          id={id}
          aria-describedby={id + '-count'}
          maxLength={limit}
          placeholder="补充集合地点或携带物品"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
        <output id={id + '-count'} htmlFor={id}>
          {notes.length} / {limit}
        </output>
      </Field>
    </div>
  )
}
