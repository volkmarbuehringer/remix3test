import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { createElement } from 'remix/component'
import { renderToString } from 'remix/component/server'
import { ClientEditPage } from './edit-page.tsx'

const sampleRow = {
  id: 42,
  name: 'Jane Doe',
  email: 'jane@example.com',
  role: 'Editor',
  status: 'Active',
  registered: Date.parse('2026-03-15'),
}

type ClientEditPageProps = Parameters<typeof ClientEditPage>[0]['props']

function renderPage(props: Partial<ClientEditPageProps> = {}): Promise<string> {
  return renderToString(
    createElement(ClientEditPage, {
      row: sampleRow,
      offset: '0',
      sort: '',
      order: 'asc',
      ...props,
    } as ClientEditPageProps),
  )
}

function inputByName(html: string, name: string): string {
  let tags = [...html.matchAll(/<input\b[^>]*>/g)].map((match) => match[0])
  return tags.find((tag) => tag.includes(`name="${name}"`)) ?? ''
}

describe('ClientEditPage', () => {
  it('renders the edit form with row data and the shared form bindings', async () => {
    let html = await renderPage({ offset: '20', sort: 'name', order: 'asc' })

    assert.ok(html.includes('Kunde bearbeiten'), 'should have edit heading')
    assert.ok(html.includes('#42'), 'should show row ID in badge')
    assert.ok(html.includes('Speichern'), 'should have submit button')
    assert.ok(html.includes('Abbrechen'), 'should have cancel link')
    assert.ok(html.includes('name="name"'), 'should render the name control')
    assert.ok(html.includes('name="email"'), 'should render the email control')
    assert.ok(html.includes('name="role"'), 'should render the role select')
    assert.ok(html.includes('name="status"'), 'should render the status select')
    assert.ok(html.includes('name="registered"'), 'should render the registration control')
    assert.ok(html.includes('type="hidden" name="_method" value="PUT"'))
  })

  it('renders the registration input with the UTC day used by the grid', async () => {
    let html = await renderPage({
      row: { ...sampleRow, registered: Date.UTC(2026, 4, 1, 23, 30) },
    })
    let input = inputByName(html, 'registered')
    assert.equal(input.match(/\bvalue="([^"]*)"/)?.[1], '2026-05-01')
  })

  it('restores submitted values and shows field errors in the shared form context', async () => {
    let html = await renderPage({
      submission: {
        values: {
          name: 'Ed',
          email: 'ed@example.com',
          role: 'Admin',
          status: 'Inactive',
          registered: '2026-05-01',
        },
        errors: {
          fields: { name: ['Der Name muss mindestens 8 Zeichen enthalten.'] },
        },
      },
    })

    let name = inputByName(html, 'name')
    assert.ok(name.includes('value="Ed"'), 'should preserve the invalid name')
    assert.ok(name.includes('aria-invalid="true"'), 'should mark the invalid control')
    let nameId = name.match(/\bid="([^"]+)"/)?.[1]
    let describedBy = name.match(/\baria-describedby="([^"]+)"/)?.[1]?.split(' ') ?? []
    assert.ok(nameId, 'the control should have a field id')
    assert.ok(describedBy.includes(`${nameId}-hint`), 'control should reference its hint id')
    assert.ok(
      describedBy.length >= 2 && name.includes('data-form-error-id='),
      'control should reference both hint and error ids',
    )
    assert.ok(html.includes('value="ed@example.com"'), 'should preserve the email value')
    assert.ok(html.includes('<option value="Admin" selected>'), 'should restore the role')
    assert.ok(html.includes('<option value="Inactive" selected>'), 'should restore the status')
    assert.ok(html.includes('value="2026-05-01"'), 'should restore the registration date')
    assert.ok(
      html.includes('role="alert"') &&
        html.includes('Der Name muss mindestens 8 Zeichen enthalten.'),
      'should render the validation message',
    )
  })

  it('keeps row role/status when an invalid submission value has no matching option', async () => {
    let html = await renderPage({
      submission: {
        values: { name: 'Ed', role: 'Owner', status: 'Paused' },
        errors: {
          fields: {
            name: ['Der Name muss mindestens 8 Zeichen enthalten.'],
            role: ['Ungültige Rolle.'],
            status: ['Ungültiger Status.'],
          },
        },
      },
    })

    assert.ok(html.includes('<option value="Editor" selected>'), 'should keep the row role')
    assert.ok(html.includes('<option value="Active" selected>'), 'should keep the row status')
  })

  it('does not nest a button inside the cancel link (invalid HTML)', async () => {
    let html = await renderPage()
    let anchors = [...html.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)].map((match) => match[0])

    assert.ok(anchors.length > 0, 'expected a cancel link')
    assert.ok(
      anchors.every((anchor) => !anchor.includes('<button')),
      'links must not wrap buttons; style the anchor itself',
    )
  })
})
