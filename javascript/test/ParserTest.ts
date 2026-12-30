import assert from 'node:assert'
import * as messages from '@cucumber/messages'
import AstBuilder from '../src/AstBuilder'
import type AstNode from '../src/AstNode'
import GherkinClassicTokenMatcher from '../src/GherkinClassicTokenMatcher'
import GherkinInMarkdownTokenMatcher from '../src/GherkinInMarkdownTokenMatcher'
import generateMessages from '../src/generateMessages'
import Parser from '../src/Parser'
import compile from '../src/pickles/compile'

describe('Parser', () => {
  describe('with Gherkin Classic', () => {
    let parser: Parser<AstNode>
    beforeEach(
      () =>
        (parser = new Parser<AstNode>(
          new AstBuilder(messages.IdGenerator.incrementing()),
          new GherkinClassicTokenMatcher()
        ))
    )

    it('parses a simple feature', () => {
      const ast = parser.parse('Feature: hello')
      const gherkinDocument: messages.GherkinDocument = {
        feature: {
          description: '',
          tags: [],
          location: { line: 1, column: 1 },
          language: 'en',
          keyword: 'Feature',
          name: 'hello',
          children: [],
        },
        comments: [],
      }
      assert.deepStrictEqual(ast, gherkinDocument)
    })

    it('parses multiple features', () => {
      const ast1 = parser.parse('Feature: hello')
      const ast2 = parser.parse('Feature: hello again')

      const gherkinDocument1: messages.GherkinDocument = {
        feature: {
          tags: [],
          description: '',
          location: { line: 1, column: 1 },
          language: 'en',
          keyword: 'Feature',
          name: 'hello',
          children: [],
        },
        comments: [],
      }
      assert.deepStrictEqual(ast1, gherkinDocument1)
      const gherkinDocument2: messages.GherkinDocument = {
        feature: {
          tags: [],
          description: '',
          location: { line: 1, column: 1 },
          language: 'en',
          keyword: 'Feature',
          name: 'hello again',
          children: [],
        },
        comments: [],
      }
      assert.deepStrictEqual(ast2, gherkinDocument2)
    })

    it('parses a feature description', () => {
      const ast = parser.parse(`Feature: hello
  This is the
  description
`)

      const gherkinDocument: messages.GherkinDocument = {
        feature: {
          tags: [],
          description: '  This is the\n  description',
          location: { line: 1, column: 1 },
          language: 'en',
          keyword: 'Feature',
          name: 'hello',
          children: [],
        },
        comments: [],
      }
      assert.deepStrictEqual(ast, gherkinDocument)
    })

    it('parses feature after parse error', () => {
      let ast: messages.GherkinDocument
      try {
        parser.parse(
          '# a comment\n' +
            'Feature: Foo\n' +
            '  Scenario: Bar\n' +
            '    Given x\n' +
            '      ```\n' +
            '      unclosed docstring\n'
        )
      } catch (_expected) {
        ast = parser.parse(
          'Feature: Foo\n' +
            '  Scenario: Bar\n' +
            '    Given x\n' +
            '      """\n' +
            '      closed docstring\n' +
            '      """'
        )
      }

      const gherkinDocument: messages.GherkinDocument = {
        feature: {
          tags: [],
          description: '',
          location: { line: 1, column: 1 },
          language: 'en',
          keyword: 'Feature',
          name: 'Foo',
          children: [
            {
              scenario: {
                id: '1',
                description: '',
                examples: [],
                keyword: 'Scenario',
                location: { line: 2, column: 3 },
                name: 'Bar',
                steps: [
                  {
                    id: '0',
                    dataTable: undefined,
                    docString: {
                      content: 'closed docstring',
                      delimiter: '"""',
                      location: { line: 4, column: 7 },
                    },
                    keyword: 'Given ',
                    keywordType: messages.StepKeywordType.CONTEXT,
                    location: { line: 3, column: 5 },
                    text: 'x',
                  },
                ],
                tags: [],
              },
            },
          ],
        },
        comments: [],
      }
      assert.deepStrictEqual(ast, gherkinDocument)
    })

    it('interpolates data tables', () => {
      const envelopes = generateMessages(
        'Feature: Foo\n' +
          '  Scenario Outline: Parenthesis\n' +
          '    Given the thing <is (not) triggered> and has <value>\n' +
          '  Examples:\n' +
          '    | is (not) triggered | value |\n' +
          '    | is triggered       | foo   |\n ',
        '',
        messages.SourceMediaType.TEXT_X_CUCUMBER_GHERKIN_PLAIN,
        { includePickles: true, newId: messages.IdGenerator.incrementing() }
      )

      const pickle = envelopes.find((envelope) => envelope.pickle).pickle

      assert.strictEqual(pickle.steps[0].text, 'the thing is triggered and has foo')
    })

    it('substitutes in column order for each Examples table, including duplicate headers', () => {
      const ast = parser.parse(`Feature: Substitution order
  Scenario Outline: <a> <b> <c>
    Given <c>
    Examples:
      | a   | b   | a       | c   |
      | <b> | <a> | done    | <b> |
      | one | two | ignored | <a> |
    Examples:
      | c   | b   | a     |
      | <b> | <a> | final |
`)
      const pickles = compile(ast, '', messages.IdGenerator.incrementing())

      assert.deepStrictEqual(
        pickles.map((pickle) => [pickle.name, pickle.steps[0].text]),
        [
          ['done done <b>', '<b>'],
          ['one two <a>', '<a>'],
          ['final final final', 'final'],
        ]
      )
    })

    it('treats placeholders and replacement dollars literally in steps and arguments', () => {
      const value = "$& $$ $1 $' $` $<name> ☃"
      const ast = parser.parse(`Feature: Literal substitution
  Scenario Outline: Scenario 1
    Given <a.b> <axb>
      | <a.b>\\|<a.b> | <empty> | 2 < 3 |
    And a step
      """text/<type>
      <<a.b>> <unknown>
      """
    Examples:
      | a.b      | empty | type  |
      | ${value} |       | plain |
`)
      const [pickle] = compile(ast, '', messages.IdGenerator.incrementing())
      const [step, docStep] = pickle.steps

      assert.strictEqual(step.text, `${value} <axb>`)
      assert.deepStrictEqual(
        step.argument.dataTable.rows[0].cells.map((cell) => cell.value),
        [`${value}|${value}`, '', '2 < 3']
      )
      assert.strictEqual(docStep.argument.docString.mediaType, 'text/plain')
      assert.strictEqual(docStep.argument.docString.content, `<${value}> <unknown>`)
    })

    it('applies later columns to long table cells and repeated DocString placeholders', () => {
      const prefix = '☃'.repeat(16_384)
      const ast = parser.parse(`Feature: Long templates
  Scenario Outline: Scenario 1
    Given a step
      | ${prefix}<amount> | ${prefix}<unknown> |
    And a step
      """
      ${'<amount>'.repeat(2200)}
      """
    Examples:
      | unused | amount  | sign |
      | x      | <sign>5 | $&   |
      | y      | 12      | €    |
`)
      const pickles = compile(ast, '', messages.IdGenerator.incrementing())

      for (const [row, amount] of ['$&5', '12'].entries()) {
        const [table, doc] = pickles[row].steps
        assert.deepStrictEqual(
          table.argument.dataTable.rows[0].cells.map((cell) => cell.value),
          [`${prefix}${amount}`, `${prefix}<unknown>`]
        )
        assert.strictEqual(doc.argument.docString.content, amount.repeat(2200))
      }
    })

    it('can change the default language', () => {
      const matcher = new GherkinClassicTokenMatcher('no')
      const parser = new Parser(new AstBuilder(messages.IdGenerator.incrementing()), matcher)
      const ast = parser.parse('Egenskap: i18n support')
      const gherkinDocument: messages.GherkinDocument = {
        feature: {
          tags: [],
          description: '',
          location: { line: 1, column: 1 },
          language: 'no',
          keyword: 'Egenskap',
          name: 'i18n support',
          children: [],
        },
        comments: [],
      }
      assert.deepStrictEqual(ast, gherkinDocument)
    })
  })

  describe('with Gherkin In Markdown', () => {
    let parser: Parser<AstNode>
    beforeEach(
      () =>
        (parser = new Parser<AstNode>(
          new AstBuilder(messages.IdGenerator.incrementing()),
          new GherkinInMarkdownTokenMatcher()
        ))
    )

    it('does not parse a feature description', () => {
      const ast = parser.parse(`# Feature: hello
This is the
description
`)

      const gherkinDocument: messages.GherkinDocument = {
        feature: {
          tags: [],
          description: '',
          location: { line: 1, column: 3 },
          language: 'en',
          keyword: 'Feature',
          name: 'hello',
          children: [],
        },
        comments: [],
      }
      assert.deepStrictEqual(ast, gherkinDocument)
    })

    it('parses a feature without a # Feature header', () => {
      const ast = parser.parse(`# Hello
This is the
description

## Scenario: hello
+ Given a step

## Some other header
`)

      const gherkinDocument: messages.GherkinDocument = {
        feature: {
          tags: [],
          location: {
            line: 1,
            column: 1,
          },
          language: 'en',
          keyword: undefined,
          name: '# Hello',
          description: '',
          children: [
            {
              scenario: {
                id: '1',
                tags: [],
                location: {
                  line: 5,
                  column: 4,
                },
                keyword: 'Scenario',
                name: 'hello',
                description: '',
                steps: [
                  {
                    id: '0',
                    location: {
                      line: 6,
                      column: 3,
                    },
                    keyword: 'Given ',
                    keywordType: messages.StepKeywordType.CONTEXT,
                    text: 'a step',
                    dataTable: undefined,
                    docString: undefined,
                  },
                ],
                examples: [],
              },
            },
          ],
        },
        comments: [],
      }
      assert.deepStrictEqual(ast, gherkinDocument)
    })

    it('parses DocString', () => {
      const markdown = `
# Feature: DocString variations
## Scenario: minimalistic
* And a DocString with an escaped alternative separator inside
  \`\`\`\`
  \`\`\`what
  \`\`\`\`
`
      const envelopes = generateMessages(
        markdown,
        'test.md',
        messages.SourceMediaType.TEXT_X_CUCUMBER_GHERKIN_MARKDOWN,
        {
          includePickles: true,
          includeGherkinDocument: true,
          newId: messages.IdGenerator.incrementing(),
        }
      )

      const pickle = envelopes.find((envelope) => envelope.pickle).pickle

      assert.strictEqual(
        pickle.steps[0].text,
        'a DocString with an escaped alternative separator inside'
      )

      assert.strictEqual(pickle.steps[0].argument.docString.content, '```what')
    })
  })
})
