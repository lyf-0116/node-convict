'use strict'

const convict = require('../')

describe('environment variable type coercion', function() {
  test("converts the string 'false' to the boolean false, never via truthiness", function() {
    const conf = convict({
      declared: {format: Boolean, default: null, env: 'DECLARED'},
      inferred: {default: true, env: 'INFERRED'},
      required: {format: Boolean, env: 'REQUIRED'}
    }, {
      env: {
        DECLARED: 'false',
        INFERRED: 'false',
        REQUIRED: 'false'
      }
    })

    expect(conf.get('declared')).toBe(false)
    expect(typeof conf.get('declared')).toBe('boolean')
    expect(conf.get('inferred')).toBe(false)
    expect(conf.get('required')).toBe(false)
    expect(function() {
      conf.validate()
    }).not.toThrow()
  })

  test('accepts the conventional false/true spellings explicitly', function() {
    const conf = convict({
      off: {format: Boolean, default: true, env: 'OFF'},
      zero: {format: Boolean, default: true, env: 'ZERO'},
      no: {format: Boolean, default: true, env: 'NO'},
      on: {format: Boolean, default: false, env: 'ON'},
      yes: {format: Boolean, default: false, env: 'YES'}
    }, {
      env: {OFF: 'FALSE', ZERO: '0', NO: 'no', ON: 'true', YES: '1'}
    })

    expect(conf.get('off')).toBe(false)
    expect(conf.get('zero')).toBe(false)
    expect(conf.get('no')).toBe(false)
    expect(conf.get('on')).toBe(true)
    expect(conf.get('yes')).toBe(true)
  })

  test('throws on a value that is not an explicit boolean spelling', function() {
    expect(function() {
      convict({flag: {format: Boolean, default: false, env: 'FLAG'}},
        {env: {FLAG: 'maybe'}})
    }).toThrow(/cannot coerce .* to a boolean/)
  })
})

describe('source precedence', function() {
  const schema = {
    db: {
      host: {format: String, default: 'default', env: 'DB_HOST', arg: 'host'},
      port: {format: 'port', default: 5432, env: 'DB_PORT'}
    }
  }

  test('follows default < file < env < argv predictably', function() {
    const conf = convict(schema, {
      env: {DB_HOST: 'from-env'},
      args: ['--host', 'from-argv']
    })
    conf.load({db: {host: 'from-file', port: 9999}})

    expect(conf.get('db.host')).toBe('from-argv')
    expect(conf.get('db.port')).toBe(9999)
  })

  test('env wins over a nested object loaded from a file at the leaf level', function() {
    const conf = convict(schema, {env: {DB_HOST: 'from-env'}})
    conf.load({db: {port: 9999}})

    expect(conf.get('db.host')).toBe('from-env')
    expect(conf.get('db.port')).toBe(9999)
  })

  test('later loads override earlier ones while env stays on top', function() {
    const conf = convict({
      foo: {format: String, default: 'd', env: 'FOO'}
    }, {env: {FOO: 'env'}})

    conf.load({foo: 'first'}).load({foo: 'second'})
    expect(conf.get('foo')).toBe('env')

    const noEnv = convict({foo: {format: String, default: 'd'}})
    noEnv.load({foo: 'first'}).load({foo: 'second'})
    expect(noEnv.get('foo')).toBe('second')
  })
})

describe('array values from string sources', function() {
  test('splits env values whether or not format Array is declared', function() {
    const declared = convict({
      hosts: {format: Array, default: null, env: 'HOSTS'}
    }, {env: {HOSTS: 'a,b,c'}})
    expect(declared.get('hosts')).toEqual(['a', 'b', 'c'])

    const inferred = convict({
      hosts: {default: [], env: 'HOSTS'}
    }, {env: {HOSTS: 'a,b,c'}})
    expect(inferred.get('hosts')).toEqual(['a', 'b', 'c'])
  })

  test('splits command line arguments and trims whitespace', function() {
    const conf = convict({
      hosts: {format: Array, default: [], arg: 'hosts'}
    }, {args: ['--hosts', 'a, b ,c']})
    expect(conf.get('hosts')).toEqual(['a', 'b', 'c'])
  })

  test('treats an empty string source as an empty array', function() {
    const conf = convict({
      hosts: {format: Array, default: [], env: 'HOSTS'}
    }, {env: {HOSTS: ''}})
    expect(conf.get('hosts')).toEqual([])
  })
})

describe('empty strings on required properties', function() {
  test('rejects an empty string on a property without a default', function() {
    const conf = convict({
      apiKey: {format: String, env: 'API_KEY'}
    }, {env: {API_KEY: ''}})

    expect(function() {
      conf.validate()
    }).toThrow(/apiKey.*must not be an empty string/)
  })

  test('rejects an empty string on an explicitly required property', function() {
    const conf = convict({
      apiKey: {format: String, default: 'set', required: true, env: 'API_KEY'}
    }, {env: {API_KEY: ''}})

    expect(function() {
      conf.validate()
    }).toThrow(/apiKey.*must not be an empty string/)
  })

  test('still accepts an empty string on optional properties', function() {
    const conf = convict({
      prefix: {format: String, default: '/foo', env: 'PREFIX'}
    }, {env: {PREFIX: ''}})

    expect(function() {
      conf.validate()
    }).not.toThrow()
    expect(conf.get('prefix')).toBe('')
  })

  test('reports a missing required property instead of leaking schema internals', function() {
    const conf = convict({
      apiKey: {format: String, env: 'API_KEY'}
    }, {env: {}})

    expect(function() {
      conf.validate()
    }).toThrow(/apiKey.*missing from config/)
  })
})

describe('scaling', function() {
  function buildSchema(keyCount) {
    const schema = {}
    for (let i = 0; i < keyCount; i++) {
      let node = schema
      for (const group of ['g0', 'g1', 'g2', 'g3']) {
        node[group] = node[group] || {}
        node = node[group]
      }
      node['key' + i] = {format: String, default: 'v' + i, env: 'K' + i}
    }
    return schema
  }

  test('parse plus validate stays linear in the number of keys', function() {
    const measure = function(keyCount) {
      const env = {}
      for (let i = 0; i < keyCount; i += 3) {
        env['K' + i] = 'env' + i
      }
      const start = process.hrtime.bigint()
      convict(buildSchema(keyCount), {env}).validate()
      return Number(process.hrtime.bigint() - start) / 1e6
    }

    const small = measure(300)
    const large = measure(2400)
    const ratio = large / 2400 / (small / 300)

    // Linear work means the per-key cost stays roughly constant; allow slack
    // for timer noise but fail on quadratic behaviour.
    expect(ratio).toBeLessThan(3)
  })

  test('reads cost the same whether the key is hot or cold', function() {
    const conf = convict(buildSchema(300), {})
    const path = 'g0.g1.g2.g3.key123'

    const timeReads = function(target) {
      const start = process.hrtime.bigint()
      for (let i = 0; i < 1000; i++) {
        target(i)
      }
      return Number(process.hrtime.bigint() - start) / 1e6
    }

    conf.get(path)
    const hot = timeReads(function() {
      return conf.get(path)
    })
    const cold = timeReads(function(i) {
      return conf.get('g0.g1.g2.g3.key' + i % 300)
    })

    // Both are O(depth) walks with no memoization, so neither path should be
    // more than a small constant factor slower than the other.
    expect(cold / Math.max(hot, 0.01)).toBeLessThan(10)
  })
})
