import {
  type DataTable,
  type DocString,
  type GherkinDocument,
  type IdGenerator,
  type Pickle,
  type PickleDocString,
  type PickleStep,
  type PickleStepArgument,
  PickleStepType,
  type PickleTable,
  type PickleTag,
  type Rule,
  type Scenario,
  type Step,
  StepKeywordType,
  type TableCell,
  type TableRow,
  type Tag,
} from '@cucumber/messages'

const pickleStepTypeFromKeyword: { [key in StepKeywordType]: PickleStepType } = {
  [StepKeywordType.UNKNOWN]: PickleStepType.UNKNOWN,
  [StepKeywordType.CONTEXT]: PickleStepType.CONTEXT,
  [StepKeywordType.ACTION]: PickleStepType.ACTION,
  [StepKeywordType.OUTCOME]: PickleStepType.OUTCOME,
  [StepKeywordType.CONJUNCTION]: null,
}

export default function compile(
  gherkinDocument: GherkinDocument,
  uri: string,
  newId: IdGenerator.NewId
): readonly Pickle[] {
  const pickles: Pickle[] = []

  if (gherkinDocument.feature == null) {
    return pickles
  }

  const feature = gherkinDocument.feature
  const language = feature.language
  const featureTags = feature.tags
  let featureBackgroundSteps: Step[] = []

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
  featureTags: readonly Tag[],
  featureBackgroundSteps: readonly Step[],
  rule: Rule,
  language: string,
  pickles: Pickle[],
  uri: string,
  newId: IdGenerator.NewId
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
  inheritedTags: readonly Tag[],
  backgroundSteps: readonly Step[],
  scenario: Scenario,
  language: string,
  pickles: Pickle[],
  uri: string,
  newId: IdGenerator.NewId
) {
  let lastKeywordType = StepKeywordType.UNKNOWN
  const steps = [] as PickleStep[]

  if (scenario.steps.length !== 0) {
    backgroundSteps.forEach((step) => {
      lastKeywordType =
        step.keywordType === StepKeywordType.CONJUNCTION ? lastKeywordType : step.keywordType
      steps.push(pickleStep(step, newId, lastKeywordType))
    })
  }

  const tags = [].concat(inheritedTags).concat(scenario.tags)

  scenario.steps.forEach((step) => {
    lastKeywordType =
      step.keywordType === StepKeywordType.CONJUNCTION ? lastKeywordType : step.keywordType
    steps.push(pickleStep(step, newId, lastKeywordType))
  })

  const pickle: Pickle = {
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
  inheritedTags: readonly Tag[],
  backgroundSteps: readonly Step[],
  scenario: Scenario,
  language: string,
  pickles: Pickle[],
  uri: string,
  newId: IdGenerator.NewId
) {
  scenario.examples
    .filter((e) => e.tableHeader)
    .forEach((examples) => {
      const variableCells = examples.tableHeader.cells
      const placeholders: Placeholder[] = []
      const firstMatches: number[] = []
      examples.tableBody.forEach((valuesRow) => {
        const interpolate = createInterpolator(variableCells, valuesRow, placeholders, firstMatches)
        let lastKeywordType = StepKeywordType.UNKNOWN
        const steps = [] as PickleStep[]
        if (scenario.steps.length !== 0) {
          backgroundSteps.forEach((step) => {
            lastKeywordType =
              step.keywordType === StepKeywordType.CONJUNCTION ? lastKeywordType : step.keywordType
            steps.push(pickleStep(step, newId, lastKeywordType))
          })
        }

        scenario.steps.forEach((scenarioOutlineStep) => {
          lastKeywordType =
            scenarioOutlineStep.keywordType === StepKeywordType.CONJUNCTION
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

function pickleDocString(
  argumentIndex: number,
  argument: DocString,
  interpolate: Interpolate
): PickleDocString {
  return {
    argumentIndex,
    content: interpolate(argument.content),
    mediaType: argument.mediaType ? interpolate(argument.mediaType) : undefined,
  }
}

function pickleTable(
  argumentIndex: number,
  argument: DataTable,
  interpolate: Interpolate
): PickleTable {
  return {
    argumentIndex,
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
}

function createPickleArguments(
  step: Step,
  interpolate: Interpolate
): PickleStepArgument | undefined {
  if (step.dataTable && step.docString) {
    const tableFirst = step.docString.location.line > step.dataTable.location.line
    return {
      docString: pickleDocString(tableFirst ? 2 : 1, step.docString, interpolate),
      dataTable: pickleTable(tableFirst ? 1 : 2, step.dataTable, interpolate),
    }
  } else if (step.dataTable) {
    return {
      dataTable: pickleTable(undefined, step.dataTable, interpolate),
    }
  } else if (step.docString) {
    return {
      docString: pickleDocString(undefined, step.docString, interpolate),
    }
  }

  return undefined
}

type Interpolate = (text: string) => string
type Placeholder = { literal: string; pattern: RegExp }

function createPlaceholder(cell: TableCell): Placeholder {
  // A global regex handles repeated placeholders with dollar-containing values in one pass.
  const literal = `<${cell.value}>`
  const escaped = literal.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')
  return { literal, pattern: new RegExp(escaped, 'g') }
}

function createInterpolator(
  variableCells: readonly TableCell[],
  valuesRow: TableRow,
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
  step: Step,
  newId: IdGenerator.NewId,
  keywordType: StepKeywordType,
  interpolate: Interpolate = (text) => text,
  valuesRow?: TableRow
): PickleStep {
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

function pickleTags(tags: Tag[]): readonly PickleTag[] {
  return tags.map(pickleTag)
}

function pickleTag(tag: Tag): PickleTag {
  return {
    name: tag.name,
    astNodeId: tag.id,
  }
}
