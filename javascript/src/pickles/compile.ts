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
      const placeholders: string[] = []
      const firstMatches = new Map<string, number>()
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

function createInterpolator(
  variableCells: readonly TableCell[],
  valuesRow: TableRow,
  placeholders: string[],
  firstMatches: Map<string, number>
): Interpolate {
  let replacements: string[]
  return (text) => {
    if (!replacements) {
      const valueCells = valuesRow ? valuesRow.cells : []
      replacements = []
      // Visit all columns in header order, pairing even sparse headers with the original cells.
      // Prepare each placeholder once per table and escape literal dollars once per value.
      variableCells.forEach((variableCell, n) => {
        const valueCell = valueCells[n]
        placeholders[replacements.length] ??= `<${variableCell.value}>`
        replacements.push(valueCell.value.replace(/\$/g, '$$$$'))
      })
    }
    if (!text.includes('<')) {
      return text
    }

    // Cache only original templates within this Examples table. A replacement can introduce
    // later placeholders, so only the first matching column is fixed across rows.
    let first = firstMatches.get(text)
    if (first === undefined) {
      first = placeholders.findIndex((placeholder) => text.includes(placeholder))
      firstMatches.set(text, first)
    }
    if (first === -1) {
      return text
    }

    for (let i = first; i < placeholders.length; i++) {
      const placeholder = placeholders[i]
      if (!text.includes(placeholder)) {
        continue
      }
      text = text.replaceAll(placeholder, replacements[i])
      if (!text.includes('<')) {
        break
      }
    }
    return text
  }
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
