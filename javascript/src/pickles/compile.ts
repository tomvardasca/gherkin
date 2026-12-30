import * as messages from '@cucumber/messages'

import IGherkinDocument = messages.GherkinDocument

const pickleStepTypeFromKeyword: { [key in messages.StepKeywordType]: messages.PickleStepType } = {
  [messages.StepKeywordType.UNKNOWN]: messages.PickleStepType.UNKNOWN,
  [messages.StepKeywordType.CONTEXT]: messages.PickleStepType.CONTEXT,
  [messages.StepKeywordType.ACTION]: messages.PickleStepType.ACTION,
  [messages.StepKeywordType.OUTCOME]: messages.PickleStepType.OUTCOME,
  [messages.StepKeywordType.CONJUNCTION]: null,
}

export default function compile(
  gherkinDocument: IGherkinDocument,
  uri: string,
  newId: messages.IdGenerator.NewId
): readonly messages.Pickle[] {
  const pickles: messages.Pickle[] = []

  if (gherkinDocument.feature == null) {
    return pickles
  }

  const feature = gherkinDocument.feature
  const language = feature.language
  const featureTags = feature.tags
  let featureBackgroundSteps: messages.Step[] = []

  feature.children.forEach((stepsContainer) => {
    if (stepsContainer.background) {
      featureBackgroundSteps = [].concat(stepsContainer.background.steps)
    } else if (stepsContainer.rule) {
      compileRule(
        featureTags,
        featureBackgroundSteps,
        stepsContainer.rule,
        language,
        pickles,
        uri,
        newId
      )
    } else if (stepsContainer.scenario.examples.length === 0) {
      compileScenario(
        featureTags,
        featureBackgroundSteps,
        stepsContainer.scenario,
        language,
        pickles,
        uri,
        newId
      )
    } else {
      compileScenarioOutline(
        featureTags,
        featureBackgroundSteps,
        stepsContainer.scenario,
        language,
        pickles,
        uri,
        newId
      )
    }
  })
  return pickles
}

function compileRule(
  featureTags: readonly messages.Tag[],
  featureBackgroundSteps: readonly messages.Step[],
  rule: messages.Rule,
  language: string,
  pickles: messages.Pickle[],
  uri: string,
  newId: messages.IdGenerator.NewId
) {
  let ruleBackgroundSteps = [].concat(featureBackgroundSteps)

  const tags = [].concat(featureTags).concat(rule.tags)

  rule.children.forEach((stepsContainer) => {
    if (stepsContainer.background) {
      ruleBackgroundSteps = ruleBackgroundSteps.concat(stepsContainer.background.steps)
    } else if (stepsContainer.scenario.examples.length === 0) {
      compileScenario(
        tags,
        ruleBackgroundSteps,
        stepsContainer.scenario,
        language,
        pickles,
        uri,
        newId
      )
    } else {
      compileScenarioOutline(
        tags,
        ruleBackgroundSteps,
        stepsContainer.scenario,
        language,
        pickles,
        uri,
        newId
      )
    }
  })
}

function compileScenario(
  inheritedTags: readonly messages.Tag[],
  backgroundSteps: readonly messages.Step[],
  scenario: messages.Scenario,
  language: string,
  pickles: messages.Pickle[],
  uri: string,
  newId: messages.IdGenerator.NewId
) {
  let lastKeywordType = messages.StepKeywordType.UNKNOWN
  const steps = [] as messages.PickleStep[]

  if (scenario.steps.length !== 0) {
    backgroundSteps.forEach((step) => {
      lastKeywordType =
        step.keywordType === messages.StepKeywordType.CONJUNCTION
          ? lastKeywordType
          : step.keywordType
      steps.push(pickleStep(step, newId, lastKeywordType))
    })
  }

  const tags = [].concat(inheritedTags).concat(scenario.tags)

  scenario.steps.forEach((step) => {
    lastKeywordType =
      step.keywordType === messages.StepKeywordType.CONJUNCTION ? lastKeywordType : step.keywordType
    steps.push(pickleStep(step, newId, lastKeywordType))
  })

  const pickle: messages.Pickle = {
    id: newId(),
    uri,
    location: scenario.location,
    astNodeIds: [scenario.id],
    tags: pickleTags(tags),
    name: scenario.name,
    language,
    steps,
  }
  pickles.push(pickle)
}

function compileScenarioOutline(
  inheritedTags: readonly messages.Tag[],
  backgroundSteps: readonly messages.Step[],
  scenario: messages.Scenario,
  language: string,
  pickles: messages.Pickle[],
  uri: string,
  newId: messages.IdGenerator.NewId
) {
  scenario.examples
    .filter((e) => e.tableHeader)
    .forEach((examples) => {
      const variableCells = examples.tableHeader.cells
      const placeholders: Placeholder[] = []
      const firstMatches: number[] = []
      examples.tableBody.forEach((valuesRow) => {
        const interpolate = createInterpolator(variableCells, valuesRow, placeholders, firstMatches)
        let lastKeywordType = messages.StepKeywordType.UNKNOWN
        const steps = [] as messages.PickleStep[]
        if (scenario.steps.length !== 0) {
          backgroundSteps.forEach((step) => {
            lastKeywordType =
              step.keywordType === messages.StepKeywordType.CONJUNCTION
                ? lastKeywordType
                : step.keywordType
            steps.push(pickleStep(step, newId, lastKeywordType))
          })
        }

        scenario.steps.forEach((scenarioOutlineStep) => {
          lastKeywordType =
            scenarioOutlineStep.keywordType === messages.StepKeywordType.CONJUNCTION
              ? lastKeywordType
              : scenarioOutlineStep.keywordType
          const step = pickleStep(
            scenarioOutlineStep,
            newId,
            lastKeywordType,
            interpolate,
            valuesRow
          )
          steps.push(step)
        })

        const id = newId()
        const tags = pickleTags(
          [].concat(inheritedTags).concat(scenario.tags).concat(examples.tags)
        )

        pickles.push({
          id,
          uri,
          location: valuesRow.location,
          astNodeIds: [scenario.id, valuesRow.id],
          name: interpolate(scenario.name),
          language,
          steps,
          tags,
        })
      })
    })
}

function createPickleArguments(
  step: messages.Step,
  interpolate: Interpolate
): messages.PickleStepArgument | undefined {
  if (step.dataTable) {
    const argument = step.dataTable
    const table: messages.PickleTable = {
      rows: argument.rows.map((row) => {
        return {
          cells: row.cells.map((cell) => {
            return {
              value: interpolate(cell.value),
            }
          }),
        }
      }),
    }
    return { dataTable: table }
  } else if (step.docString) {
    const argument = step.docString
    const docString: messages.PickleDocString = {
      content: interpolate(argument.content),
    }
    if (argument.mediaType) {
      docString.mediaType = interpolate(argument.mediaType)
    }
    return { docString }
  }
}

type Interpolate = (text: string) => string
type Placeholder = { literal: string; pattern: RegExp }

function createPlaceholder(cell: messages.TableCell): Placeholder {
  // ES2019 has no String.replaceAll, so compile a literal matcher once per header.
  const literal = `<${cell.value}>`
  const escaped = literal.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')
  return { literal, pattern: new RegExp(escaped, 'g') }
}

function createInterpolator(
  variableCells: readonly messages.TableCell[],
  valuesRow: messages.TableRow,
  placeholders: Placeholder[],
  firstMatches: number[]
): Interpolate {
  let replacements: string[]
  let nextField = 0
  return (text) => {
    if (!replacements) {
      const valueCells = valuesRow ? valuesRow.cells : []
      replacements = []
      // Visit all columns in header order, pairing even sparse headers with the original cells.
      // Prepare each placeholder once per table and escape literal dollars once per value.
      variableCells.forEach((variableCell, n) => {
        const valueCell = valueCells[n]
        placeholders[replacements.length] ??= createPlaceholder(variableCell)
        replacements.push(valueCell.value.replace(/\$/g, '$$$$'))
      })
    }
    // Each Examples row visits the same outline fields in the same order. Index by position
    // to avoid hashing long strings. Only the first match is fixed across rows, since a
    // replacement can introduce later placeholders.
    const field = nextField++
    firstMatches[field] ??= firstColumnToTry(text, placeholders)
    const first = firstMatches[field]
    if (first === -1) {
      return text
    }

    for (let i = first; i < placeholders.length; i++) {
      const { literal, pattern } = placeholders[i]
      if (i !== first && !text.includes(literal)) {
        continue
      }
      text = text.replace(pattern, replacements[i])
      if (i + 1 < placeholders.length && !text.includes('<')) {
        break
      }
    }
    return text
  }
}

function firstColumnToTry(text: string, placeholders: readonly Placeholder[]): number {
  // A single replacement already checks for a match, so it needs no preliminary scan.
  if (placeholders.length === 1) {
    return 0
  }
  return text.includes('<') ? placeholders.findIndex(({ literal }) => text.includes(literal)) : -1
}

function pickleStep(
  step: messages.Step,
  newId: messages.IdGenerator.NewId,
  keywordType: messages.StepKeywordType,
  interpolate: Interpolate = (text) => text,
  valuesRow?: messages.TableRow
): messages.PickleStep {
  const astNodeIds = [step.id]
  if (valuesRow) {
    astNodeIds.push(valuesRow.id)
  }

  return {
    id: newId(),
    text: interpolate(step.text),
    type: pickleStepTypeFromKeyword[keywordType],
    argument: createPickleArguments(step, interpolate),
    astNodeIds: astNodeIds,
  }
}

function pickleTags(tags: messages.Tag[]): readonly messages.PickleTag[] {
  return tags.map(pickleTag)
}

function pickleTag(tag: messages.Tag): messages.PickleTag {
  return {
    name: tag.name,
    astNodeId: tag.id,
  }
}
