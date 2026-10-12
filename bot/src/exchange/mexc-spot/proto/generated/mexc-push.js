/*eslint-disable block-scoped-var, id-length, no-control-regex, no-magic-numbers, no-mixed-operators, no-prototype-builtins, no-redeclare, no-shadow, no-var, sort-vars, default-case, jsdoc/require-param*/
import $protobuf from "protobufjs/minimal.js";

// Common aliases
const $Reader = $protobuf.Reader, $Writer = $protobuf.Writer, $util = $protobuf.util;
const $Object = $util.global.Object, $undefined = $util.global.undefined, $Error = $util.global.Error, $RangeError = $util.global.RangeError, $TypeError = $util.global.TypeError, $String = $util.global.String, $parseInt = $util.global.parseInt, $BigInt = $util.global.BigInt, $Number = $util.global.Number, $Array = $util.global.Array, $Boolean = $util.global.Boolean;

// Exported root namespace
const $root = $protobuf.roots["default"] || ($protobuf.roots["default"] = {});

export const PushDataV3ApiWrapper = $root.PushDataV3ApiWrapper = (() => {

    /**
     * Properties of a PushDataV3ApiWrapper.
     * @typedef {Object} PushDataV3ApiWrapper.$Properties
     * @property {string|null} [channel] PushDataV3ApiWrapper channel
     * @property {PrivateDealsV3Api.$Properties|null} [privateDeals] PushDataV3ApiWrapper privateDeals
     * @property {PublicAggreDepthsV3Api.$Properties|null} [publicAggreDepths] PushDataV3ApiWrapper publicAggreDepths
     * @property {PublicAggreDealsV3Api.$Properties|null} [publicAggreDeals] PushDataV3ApiWrapper publicAggreDeals
     * @property {PublicAggreBookTickerV3Api.$Properties|null} [publicAggreBookTicker] PushDataV3ApiWrapper publicAggreBookTicker
     * @property {string|null} [symbol] PushDataV3ApiWrapper symbol
     * @property {string|null} [symbolId] PushDataV3ApiWrapper symbolId
     * @property {number|null} [createTime] PushDataV3ApiWrapper createTime
     * @property {number|null} [sendTime] PushDataV3ApiWrapper sendTime
     * @property {"privateDeals"|"publicAggreDepths"|"publicAggreDeals"|"publicAggreBookTicker"} [body] PushDataV3ApiWrapper body
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */

    /**
     * Properties of a PushDataV3ApiWrapper.
     * @exports IPushDataV3ApiWrapper
     * @interface IPushDataV3ApiWrapper
     * @augments PushDataV3ApiWrapper.$Properties
     * @deprecated Use PushDataV3ApiWrapper.$Properties instead.
     */

    /**
     * Narrowed shape of a PushDataV3ApiWrapper.
     * @typedef {{
     *   channel?: string|null;
     *   privateDeals?: PrivateDealsV3Api.$Shape|null;
     *   publicAggreDepths?: PublicAggreDepthsV3Api.$Shape|null;
     *   publicAggreDeals?: PublicAggreDealsV3Api.$Shape|null;
     *   publicAggreBookTicker?: PublicAggreBookTickerV3Api.$Shape|null;
     *   symbol?: string|null;
     *   symbolId?: string|null;
     *   createTime?: number|null;
     *   sendTime?: number|null;
     *   $unknowns?: Array.<Uint8Array>;
     * } & (
     *   ({ body?: undefined; privateDeals?: null; publicAggreDepths?: null; publicAggreDeals?: null; publicAggreBookTicker?: null }|{ body?: "privateDeals"; privateDeals: PrivateDealsV3Api.$Shape; publicAggreDepths?: null; publicAggreDeals?: null; publicAggreBookTicker?: null }|{ body?: "publicAggreDepths"; privateDeals?: null; publicAggreDepths: PublicAggreDepthsV3Api.$Shape; publicAggreDeals?: null; publicAggreBookTicker?: null }|{ body?: "publicAggreDeals"; privateDeals?: null; publicAggreDepths?: null; publicAggreDeals: PublicAggreDealsV3Api.$Shape; publicAggreBookTicker?: null }|{ body?: "publicAggreBookTicker"; privateDeals?: null; publicAggreDepths?: null; publicAggreDeals?: null; publicAggreBookTicker: PublicAggreBookTickerV3Api.$Shape })
     * )} PushDataV3ApiWrapper.$Shape
     */

    /**
     * Constructs a new PushDataV3ApiWrapper.
     * @exports PushDataV3ApiWrapper
     * @classdesc Represents a PushDataV3ApiWrapper.
     * @constructor
     * @param {PushDataV3ApiWrapper.$Properties=} [properties] Properties to set
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */
    const PushDataV3ApiWrapper = function (properties) {
        if (properties)
            for (let keys = $Object.keys(properties), i = 0; i < keys.length; ++i)
                if (properties[keys[i]] != null && keys[i] !== "__proto__")
                    this[keys[i]] = properties[keys[i]];
    };

    /**
     * PushDataV3ApiWrapper channel.
     * @member {string} channel
     * @memberof PushDataV3ApiWrapper
     * @instance
     */
    PushDataV3ApiWrapper.prototype.channel = "";

    /**
     * PushDataV3ApiWrapper privateDeals.
     * @member {PrivateDealsV3Api.$Properties|null|undefined} privateDeals
     * @memberof PushDataV3ApiWrapper
     * @instance
     */
    PushDataV3ApiWrapper.prototype.privateDeals = null;

    /**
     * PushDataV3ApiWrapper publicAggreDepths.
     * @member {PublicAggreDepthsV3Api.$Properties|null|undefined} publicAggreDepths
     * @memberof PushDataV3ApiWrapper
     * @instance
     */
    PushDataV3ApiWrapper.prototype.publicAggreDepths = null;

    /**
     * PushDataV3ApiWrapper publicAggreDeals.
     * @member {PublicAggreDealsV3Api.$Properties|null|undefined} publicAggreDeals
     * @memberof PushDataV3ApiWrapper
     * @instance
     */
    PushDataV3ApiWrapper.prototype.publicAggreDeals = null;

    /**
     * PushDataV3ApiWrapper publicAggreBookTicker.
     * @member {PublicAggreBookTickerV3Api.$Properties|null|undefined} publicAggreBookTicker
     * @memberof PushDataV3ApiWrapper
     * @instance
     */
    PushDataV3ApiWrapper.prototype.publicAggreBookTicker = null;

    /**
     * PushDataV3ApiWrapper symbol.
     * @member {string|null|undefined} symbol
     * @memberof PushDataV3ApiWrapper
     * @instance
     */
    PushDataV3ApiWrapper.prototype.symbol = null;

    /**
     * PushDataV3ApiWrapper symbolId.
     * @member {string|null|undefined} symbolId
     * @memberof PushDataV3ApiWrapper
     * @instance
     */
    PushDataV3ApiWrapper.prototype.symbolId = null;

    /**
     * PushDataV3ApiWrapper createTime.
     * @member {number|null|undefined} createTime
     * @memberof PushDataV3ApiWrapper
     * @instance
     */
    PushDataV3ApiWrapper.prototype.createTime = null;

    /**
     * PushDataV3ApiWrapper sendTime.
     * @member {number|null|undefined} sendTime
     * @memberof PushDataV3ApiWrapper
     * @instance
     */
    PushDataV3ApiWrapper.prototype.sendTime = null;

    // OneOf field names bound to virtual getters and setters
    let $oneOfFields;

    /**
     * PushDataV3ApiWrapper body.
     * @member {"privateDeals"|"publicAggreDepths"|"publicAggreDeals"|"publicAggreBookTicker"|undefined} body
     * @memberof PushDataV3ApiWrapper
     * @instance
     */
    $Object.defineProperty(PushDataV3ApiWrapper.prototype, "body", {
        get: $util.oneOfGetter($oneOfFields = ["privateDeals", "publicAggreDepths", "publicAggreDeals", "publicAggreBookTicker"]),
        set: $util.oneOfSetter($oneOfFields)
    });

    // Virtual OneOf for proto3 optional field
    $Object.defineProperty(PushDataV3ApiWrapper.prototype, "_symbol", {
        get: $util.oneOfGetter($oneOfFields = ["symbol"]),
        set: $util.oneOfSetter($oneOfFields)
    });

    // Virtual OneOf for proto3 optional field
    $Object.defineProperty(PushDataV3ApiWrapper.prototype, "_symbolId", {
        get: $util.oneOfGetter($oneOfFields = ["symbolId"]),
        set: $util.oneOfSetter($oneOfFields)
    });

    // Virtual OneOf for proto3 optional field
    $Object.defineProperty(PushDataV3ApiWrapper.prototype, "_createTime", {
        get: $util.oneOfGetter($oneOfFields = ["createTime"]),
        set: $util.oneOfSetter($oneOfFields)
    });

    // Virtual OneOf for proto3 optional field
    $Object.defineProperty(PushDataV3ApiWrapper.prototype, "_sendTime", {
        get: $util.oneOfGetter($oneOfFields = ["sendTime"]),
        set: $util.oneOfSetter($oneOfFields)
    });

    /**
     * Creates a new PushDataV3ApiWrapper instance using the specified properties.
     * @function create
     * @memberof PushDataV3ApiWrapper
     * @static
     * @param {PushDataV3ApiWrapper.$Properties=} [properties] Properties to set
     * @returns {PushDataV3ApiWrapper} PushDataV3ApiWrapper instance
     * @type {{
     *   (properties: PushDataV3ApiWrapper.$Shape): PushDataV3ApiWrapper & PushDataV3ApiWrapper.$Shape;
     *   (properties?: PushDataV3ApiWrapper.$Properties): PushDataV3ApiWrapper;
     * }}
     */
    PushDataV3ApiWrapper.create = function(properties) {
        return new PushDataV3ApiWrapper(properties);
    };

    /**
     * Encodes the specified PushDataV3ApiWrapper message. Does not implicitly {@link PushDataV3ApiWrapper.verify|verify} messages.
     * @function encode
     * @memberof PushDataV3ApiWrapper
     * @static
     * @param {PushDataV3ApiWrapper.$Properties} message PushDataV3ApiWrapper message or plain object to encode
     * @param {$protobuf.Writer} [writer] Writer to encode to
     * @returns {$protobuf.Writer} Writer
     */
    PushDataV3ApiWrapper.encode = function (message, writer, _depth) {
        if (!writer)
            writer = $Writer.create();
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        if (message.channel != null && $Object.hasOwnProperty.call(message, "channel") && message.channel !== "")
            writer.uint32(/* id 1, wireType 2 =*/10).string(message.channel);
        if (message.symbol != null && $Object.hasOwnProperty.call(message, "symbol"))
            writer.uint32(/* id 3, wireType 2 =*/26).string(message.symbol);
        if (message.symbolId != null && $Object.hasOwnProperty.call(message, "symbolId"))
            writer.uint32(/* id 4, wireType 2 =*/34).string(message.symbolId);
        if (message.createTime != null && $Object.hasOwnProperty.call(message, "createTime"))
            writer.uint32(/* id 5, wireType 0 =*/40).int64(message.createTime);
        if (message.sendTime != null && $Object.hasOwnProperty.call(message, "sendTime"))
            writer.uint32(/* id 6, wireType 0 =*/48).int64(message.sendTime);
        if (message.privateDeals != null && $Object.hasOwnProperty.call(message, "privateDeals"))
            $root.PrivateDealsV3Api.encode(message.privateDeals, writer.uint32(/* id 306, wireType 2 =*/2450).fork(), _depth + 1).ldelim();
        if (message.publicAggreDepths != null && $Object.hasOwnProperty.call(message, "publicAggreDepths"))
            $root.PublicAggreDepthsV3Api.encode(message.publicAggreDepths, writer.uint32(/* id 313, wireType 2 =*/2506).fork(), _depth + 1).ldelim();
        if (message.publicAggreDeals != null && $Object.hasOwnProperty.call(message, "publicAggreDeals"))
            $root.PublicAggreDealsV3Api.encode(message.publicAggreDeals, writer.uint32(/* id 314, wireType 2 =*/2514).fork(), _depth + 1).ldelim();
        if (message.publicAggreBookTicker != null && $Object.hasOwnProperty.call(message, "publicAggreBookTicker"))
            $root.PublicAggreBookTickerV3Api.encode(message.publicAggreBookTicker, writer.uint32(/* id 315, wireType 2 =*/2522).fork(), _depth + 1).ldelim();
        if (message.$unknowns != null && $Object.hasOwnProperty.call(message, "$unknowns"))
            for (let i = 0; i < message.$unknowns.length; ++i)
                writer.raw(message.$unknowns[i]);
        return writer;
    };

    /**
     * Decodes a PushDataV3ApiWrapper message from the specified reader or buffer.
     * @function decode
     * @memberof PushDataV3ApiWrapper
     * @static
     * @param {$protobuf.Reader|Uint8Array} reader Reader or buffer to decode from
     * @param {number} [length] Message length if known beforehand
     * @returns {PushDataV3ApiWrapper & PushDataV3ApiWrapper.$Shape} PushDataV3ApiWrapper
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    PushDataV3ApiWrapper.decode = function (reader, length, _end, _depth, _target) {
        if (!(reader instanceof $Reader))
            reader = $Reader.create(reader);
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $Reader.recursionLimit)
            throw $Error("max depth exceeded");
        let end, message, value;
        if (length === $undefined)
            end = reader.len;
        else {
            end = reader.pos + length;
            if (end > reader.len)
                throw $RangeError("index out of range");
            length = reader.len;
            reader.len = end;
        }
        message = _target || new $root.PushDataV3ApiWrapper();
        while (reader.pos < end) {
            let start = reader.pos;
            let tag = reader.tag();
            if (tag === _end) {
                _end = $undefined;
                break;
            }
            let wireType = tag & 7;
            switch (tag >>>= 3) {
            case 1: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.channel = value;
                    else
                        delete message.channel;
                    continue;
                }
            case 306: {
                    if (wireType !== 2)
                        break;
                    message.privateDeals = $root.PrivateDealsV3Api.decode(reader, reader.uint32(), $undefined, _depth + 1, message.privateDeals);
                    message.body = "privateDeals";
                    continue;
                }
            case 313: {
                    if (wireType !== 2)
                        break;
                    message.publicAggreDepths = $root.PublicAggreDepthsV3Api.decode(reader, reader.uint32(), $undefined, _depth + 1, message.publicAggreDepths);
                    message.body = "publicAggreDepths";
                    continue;
                }
            case 314: {
                    if (wireType !== 2)
                        break;
                    message.publicAggreDeals = $root.PublicAggreDealsV3Api.decode(reader, reader.uint32(), $undefined, _depth + 1, message.publicAggreDeals);
                    message.body = "publicAggreDeals";
                    continue;
                }
            case 315: {
                    if (wireType !== 2)
                        break;
                    message.publicAggreBookTicker = $root.PublicAggreBookTickerV3Api.decode(reader, reader.uint32(), $undefined, _depth + 1, message.publicAggreBookTicker);
                    message.body = "publicAggreBookTicker";
                    continue;
                }
            case 3: {
                    if (wireType !== 2)
                        break;
                    message.symbol = reader.stringVerify();
                    message._symbol = "symbol";
                    continue;
                }
            case 4: {
                    if (wireType !== 2)
                        break;
                    message.symbolId = reader.stringVerify();
                    message._symbolId = "symbolId";
                    continue;
                }
            case 5: {
                    if (wireType !== 0)
                        break;
                    message.createTime = reader.int64();
                    message._createTime = "createTime";
                    continue;
                }
            case 6: {
                    if (wireType !== 0)
                        break;
                    message.sendTime = reader.int64();
                    message._sendTime = "sendTime";
                    continue;
                }
            }
            reader.skipType(wireType, _depth, tag);
            if (!reader.discardUnknown) {
                $util.makeProp(message, "$unknowns", false);
                (message.$unknowns || (message.$unknowns = [])).push(reader.raw(start, reader.pos));
            }
        }
        if (length !== $undefined) {
            if (reader.pos !== end)
                throw $RangeError("index out of range");
            reader.len = length;
        }
        if (_end !== $undefined)
            throw $Error("missing end group");
        return message;
    };

    /**
     * Verifies a PushDataV3ApiWrapper message.
     * @function verify
     * @memberof PushDataV3ApiWrapper
     * @static
     * @param {Object.<string,*>} message Plain object to verify
     * @returns {string|null} `null` if valid, otherwise the reason why it is not
     */
    PushDataV3ApiWrapper.verify = function (message, _depth) {
        if (typeof message !== "object" || message === null)
            return "object expected";
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            return "max depth exceeded";
        let properties = {};
        if (message.channel != null && $Object.hasOwnProperty.call(message, "channel"))
            if (!$util.isString(message.channel))
                return "channel: string expected";
        if (message.privateDeals != null && $Object.hasOwnProperty.call(message, "privateDeals")) {
            properties.body = 1;
            {
                let error = $root.PrivateDealsV3Api.verify(message.privateDeals, _depth + 1);
                if (error)
                    return "privateDeals." + error;
            }
        }
        if (message.publicAggreDepths != null && $Object.hasOwnProperty.call(message, "publicAggreDepths")) {
            if (properties.body === 1)
                return "body: multiple values";
            properties.body = 1;
            {
                let error = $root.PublicAggreDepthsV3Api.verify(message.publicAggreDepths, _depth + 1);
                if (error)
                    return "publicAggreDepths." + error;
            }
        }
        if (message.publicAggreDeals != null && $Object.hasOwnProperty.call(message, "publicAggreDeals")) {
            if (properties.body === 1)
                return "body: multiple values";
            properties.body = 1;
            {
                let error = $root.PublicAggreDealsV3Api.verify(message.publicAggreDeals, _depth + 1);
                if (error)
                    return "publicAggreDeals." + error;
            }
        }
        if (message.publicAggreBookTicker != null && $Object.hasOwnProperty.call(message, "publicAggreBookTicker")) {
            if (properties.body === 1)
                return "body: multiple values";
            properties.body = 1;
            {
                let error = $root.PublicAggreBookTickerV3Api.verify(message.publicAggreBookTicker, _depth + 1);
                if (error)
                    return "publicAggreBookTicker." + error;
            }
        }
        if (message.symbol != null && $Object.hasOwnProperty.call(message, "symbol")) {
            properties._symbol = 1;
            if (!$util.isString(message.symbol))
                return "symbol: string expected";
        }
        if (message.symbolId != null && $Object.hasOwnProperty.call(message, "symbolId")) {
            properties._symbolId = 1;
            if (!$util.isString(message.symbolId))
                return "symbolId: string expected";
        }
        if (message.createTime != null && $Object.hasOwnProperty.call(message, "createTime")) {
            properties._createTime = 1;
            if (!$util.isInteger(message.createTime) && !(message.createTime && $util.isInteger(message.createTime.low) && $util.isInteger(message.createTime.high)))
                return "createTime: integer|Long expected";
        }
        if (message.sendTime != null && $Object.hasOwnProperty.call(message, "sendTime")) {
            properties._sendTime = 1;
            if (!$util.isInteger(message.sendTime) && !(message.sendTime && $util.isInteger(message.sendTime.low) && $util.isInteger(message.sendTime.high)))
                return "sendTime: integer|Long expected";
        }
        return null;
    };

    /**
     * Creates a PushDataV3ApiWrapper message from a plain object. Also converts values to their respective internal types.
     * @function fromObject
     * @memberof PushDataV3ApiWrapper
     * @static
     * @param {Object.<string,*>} object Plain object
     * @returns {PushDataV3ApiWrapper} PushDataV3ApiWrapper
     */
    PushDataV3ApiWrapper.fromObject = function (object, _depth) {
        if (object instanceof $root.PushDataV3ApiWrapper)
            return object;
        if (!$util.isObject(object))
            throw $TypeError(".PushDataV3ApiWrapper: object expected");
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let message = new $root.PushDataV3ApiWrapper();
        if (object.channel != null)
            if (typeof object.channel !== "string" || object.channel.length)
                message.channel = $String(object.channel);
        if (object.privateDeals != null) {
            if (!$util.isObject(object.privateDeals))
                throw $TypeError(".PushDataV3ApiWrapper.privateDeals: object expected");
            message.privateDeals = $root.PrivateDealsV3Api.fromObject(object.privateDeals, _depth + 1);
        }
        if (object.publicAggreDepths != null) {
            if (!$util.isObject(object.publicAggreDepths))
                throw $TypeError(".PushDataV3ApiWrapper.publicAggreDepths: object expected");
            message.publicAggreDepths = $root.PublicAggreDepthsV3Api.fromObject(object.publicAggreDepths, _depth + 1);
        }
        if (object.publicAggreDeals != null) {
            if (!$util.isObject(object.publicAggreDeals))
                throw $TypeError(".PushDataV3ApiWrapper.publicAggreDeals: object expected");
            message.publicAggreDeals = $root.PublicAggreDealsV3Api.fromObject(object.publicAggreDeals, _depth + 1);
        }
        if (object.publicAggreBookTicker != null) {
            if (!$util.isObject(object.publicAggreBookTicker))
                throw $TypeError(".PushDataV3ApiWrapper.publicAggreBookTicker: object expected");
            message.publicAggreBookTicker = $root.PublicAggreBookTickerV3Api.fromObject(object.publicAggreBookTicker, _depth + 1);
        }
        if (object.symbol != null)
            message.symbol = $String(object.symbol);
        if (object.symbolId != null)
            message.symbolId = $String(object.symbolId);
        if (object.createTime != null)
            if ($util.Long)
                message.createTime = $util.Long.fromValue(object.createTime, false);
            else if (typeof object.createTime === "string")
                message.createTime = $parseInt(object.createTime, 10);
            else if (typeof object.createTime === "number")
                message.createTime = object.createTime;
            else if (typeof object.createTime === "object")
                message.createTime = new $util.LongBits(object.createTime.low >>> 0, object.createTime.high >>> 0).toNumber();
        if (object.sendTime != null)
            if ($util.Long)
                message.sendTime = $util.Long.fromValue(object.sendTime, false);
            else if (typeof object.sendTime === "string")
                message.sendTime = $parseInt(object.sendTime, 10);
            else if (typeof object.sendTime === "number")
                message.sendTime = object.sendTime;
            else if (typeof object.sendTime === "object")
                message.sendTime = new $util.LongBits(object.sendTime.low >>> 0, object.sendTime.high >>> 0).toNumber();
        return message;
    };

    /**
     * Creates a plain object from a PushDataV3ApiWrapper message. Also converts values to other types if specified.
     * @function toObject
     * @memberof PushDataV3ApiWrapper
     * @static
     * @param {PushDataV3ApiWrapper} message PushDataV3ApiWrapper
     * @param {$protobuf.IConversionOptions} [options] Conversion options
     * @returns {Object.<string,*>} Plain object
     */
    PushDataV3ApiWrapper.toObject = function (message, options, _depth) {
        if (!options)
            options = {};
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let object = {};
        if (options.defaults)
            object.channel = "";
        if (message.channel != null && $Object.hasOwnProperty.call(message, "channel"))
            object.channel = message.channel;
        if (message.symbol != null && $Object.hasOwnProperty.call(message, "symbol"))
            object.symbol = message.symbol;
        if (message.symbolId != null && $Object.hasOwnProperty.call(message, "symbolId"))
            object.symbolId = message.symbolId;
        if (message.createTime != null && $Object.hasOwnProperty.call(message, "createTime"))
            if (typeof $BigInt !== "undefined" && options.longs === $BigInt)
                object.createTime = typeof message.createTime === "number" ? $BigInt(message.createTime) : $util.Long.fromBits(message.createTime.low >>> 0, message.createTime.high >>> 0, false).toBigInt();
            else if (typeof message.createTime === "number")
                object.createTime = options.longs === $String ? $String(message.createTime) : message.createTime;
            else
                object.createTime = options.longs === $String ? $util.Long.prototype.toString.call(message.createTime) : options.longs === $Number ? new $util.LongBits(message.createTime.low >>> 0, message.createTime.high >>> 0).toNumber() : message.createTime;
        if (message.sendTime != null && $Object.hasOwnProperty.call(message, "sendTime"))
            if (typeof $BigInt !== "undefined" && options.longs === $BigInt)
                object.sendTime = typeof message.sendTime === "number" ? $BigInt(message.sendTime) : $util.Long.fromBits(message.sendTime.low >>> 0, message.sendTime.high >>> 0, false).toBigInt();
            else if (typeof message.sendTime === "number")
                object.sendTime = options.longs === $String ? $String(message.sendTime) : message.sendTime;
            else
                object.sendTime = options.longs === $String ? $util.Long.prototype.toString.call(message.sendTime) : options.longs === $Number ? new $util.LongBits(message.sendTime.low >>> 0, message.sendTime.high >>> 0).toNumber() : message.sendTime;
        if (message.privateDeals != null && $Object.hasOwnProperty.call(message, "privateDeals")) {
            object.privateDeals = $root.PrivateDealsV3Api.toObject(message.privateDeals, options, _depth + 1);
            if (options.oneofs)
                object.body = "privateDeals";
        }
        if (message.publicAggreDepths != null && $Object.hasOwnProperty.call(message, "publicAggreDepths")) {
            object.publicAggreDepths = $root.PublicAggreDepthsV3Api.toObject(message.publicAggreDepths, options, _depth + 1);
            if (options.oneofs)
                object.body = "publicAggreDepths";
        }
        if (message.publicAggreDeals != null && $Object.hasOwnProperty.call(message, "publicAggreDeals")) {
            object.publicAggreDeals = $root.PublicAggreDealsV3Api.toObject(message.publicAggreDeals, options, _depth + 1);
            if (options.oneofs)
                object.body = "publicAggreDeals";
        }
        if (message.publicAggreBookTicker != null && $Object.hasOwnProperty.call(message, "publicAggreBookTicker")) {
            object.publicAggreBookTicker = $root.PublicAggreBookTickerV3Api.toObject(message.publicAggreBookTicker, options, _depth + 1);
            if (options.oneofs)
                object.body = "publicAggreBookTicker";
        }
        return object;
    };

    /**
     * Converts this PushDataV3ApiWrapper to JSON.
     * @function toJSON
     * @memberof PushDataV3ApiWrapper
     * @instance
     * @returns {Object.<string,*>} JSON object
     */
    PushDataV3ApiWrapper.prototype.toJSON = function() {
        return PushDataV3ApiWrapper.toObject(this, $protobuf.util.toJSONOptions);
    };

    return PushDataV3ApiWrapper;
})();

export const PublicAggreDepthsV3Api = $root.PublicAggreDepthsV3Api = (() => {

    /**
     * Properties of a PublicAggreDepthsV3Api.
     * @typedef {Object} PublicAggreDepthsV3Api.$Properties
     * @property {Array.<PublicAggreDepthV3ApiItem.$Properties>|null} [asks] PublicAggreDepthsV3Api asks
     * @property {Array.<PublicAggreDepthV3ApiItem.$Properties>|null} [bids] PublicAggreDepthsV3Api bids
     * @property {string|null} [eventType] PublicAggreDepthsV3Api eventType
     * @property {string|null} [fromVersion] PublicAggreDepthsV3Api fromVersion
     * @property {string|null} [toVersion] PublicAggreDepthsV3Api toVersion
     * @property {number|null} [lastOrderCreateTime] PublicAggreDepthsV3Api lastOrderCreateTime
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */

    /**
     * Properties of a PublicAggreDepthsV3Api.
     * @exports IPublicAggreDepthsV3Api
     * @interface IPublicAggreDepthsV3Api
     * @augments PublicAggreDepthsV3Api.$Properties
     * @deprecated Use PublicAggreDepthsV3Api.$Properties instead.
     */

    /**
     * Shape of a PublicAggreDepthsV3Api.
     * @typedef {PublicAggreDepthsV3Api.$Properties} PublicAggreDepthsV3Api.$Shape
     */

    /**
     * Constructs a new PublicAggreDepthsV3Api.
     * @exports PublicAggreDepthsV3Api
     * @classdesc Represents a PublicAggreDepthsV3Api.
     * @constructor
     * @param {PublicAggreDepthsV3Api.$Properties=} [properties] Properties to set
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */
    const PublicAggreDepthsV3Api = function (properties) {
        this.asks = [];
        this.bids = [];
        if (properties)
            for (let keys = $Object.keys(properties), i = 0; i < keys.length; ++i)
                if (properties[keys[i]] != null && keys[i] !== "__proto__")
                    this[keys[i]] = properties[keys[i]];
    };

    /**
     * PublicAggreDepthsV3Api asks.
     * @member {Array.<PublicAggreDepthV3ApiItem.$Properties>} asks
     * @memberof PublicAggreDepthsV3Api
     * @instance
     */
    PublicAggreDepthsV3Api.prototype.asks = $util.emptyArray;

    /**
     * PublicAggreDepthsV3Api bids.
     * @member {Array.<PublicAggreDepthV3ApiItem.$Properties>} bids
     * @memberof PublicAggreDepthsV3Api
     * @instance
     */
    PublicAggreDepthsV3Api.prototype.bids = $util.emptyArray;

    /**
     * PublicAggreDepthsV3Api eventType.
     * @member {string} eventType
     * @memberof PublicAggreDepthsV3Api
     * @instance
     */
    PublicAggreDepthsV3Api.prototype.eventType = "";

    /**
     * PublicAggreDepthsV3Api fromVersion.
     * @member {string} fromVersion
     * @memberof PublicAggreDepthsV3Api
     * @instance
     */
    PublicAggreDepthsV3Api.prototype.fromVersion = "";

    /**
     * PublicAggreDepthsV3Api toVersion.
     * @member {string} toVersion
     * @memberof PublicAggreDepthsV3Api
     * @instance
     */
    PublicAggreDepthsV3Api.prototype.toVersion = "";

    /**
     * PublicAggreDepthsV3Api lastOrderCreateTime.
     * @member {number} lastOrderCreateTime
     * @memberof PublicAggreDepthsV3Api
     * @instance
     */
    PublicAggreDepthsV3Api.prototype.lastOrderCreateTime = $util.Long ? $util.Long.fromBits(0,0,false) : 0;

    /**
     * Creates a new PublicAggreDepthsV3Api instance using the specified properties.
     * @function create
     * @memberof PublicAggreDepthsV3Api
     * @static
     * @param {PublicAggreDepthsV3Api.$Properties=} [properties] Properties to set
     * @returns {PublicAggreDepthsV3Api} PublicAggreDepthsV3Api instance
     * @type {{
     *   (properties: PublicAggreDepthsV3Api.$Shape): PublicAggreDepthsV3Api & PublicAggreDepthsV3Api.$Shape;
     *   (properties?: PublicAggreDepthsV3Api.$Properties): PublicAggreDepthsV3Api;
     * }}
     */
    PublicAggreDepthsV3Api.create = function(properties) {
        return new PublicAggreDepthsV3Api(properties);
    };

    /**
     * Encodes the specified PublicAggreDepthsV3Api message. Does not implicitly {@link PublicAggreDepthsV3Api.verify|verify} messages.
     * @function encode
     * @memberof PublicAggreDepthsV3Api
     * @static
     * @param {PublicAggreDepthsV3Api.$Properties} message PublicAggreDepthsV3Api message or plain object to encode
     * @param {$protobuf.Writer} [writer] Writer to encode to
     * @returns {$protobuf.Writer} Writer
     */
    PublicAggreDepthsV3Api.encode = function (message, writer, _depth) {
        if (!writer)
            writer = $Writer.create();
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        if (message.asks != null && message.asks.length)
            for (let i = 0; i < message.asks.length; ++i)
                $root.PublicAggreDepthV3ApiItem.encode(message.asks[i], writer.uint32(/* id 1, wireType 2 =*/10).fork(), _depth + 1).ldelim();
        if (message.bids != null && message.bids.length)
            for (let i = 0; i < message.bids.length; ++i)
                $root.PublicAggreDepthV3ApiItem.encode(message.bids[i], writer.uint32(/* id 2, wireType 2 =*/18).fork(), _depth + 1).ldelim();
        if (message.eventType != null && $Object.hasOwnProperty.call(message, "eventType") && message.eventType !== "")
            writer.uint32(/* id 3, wireType 2 =*/26).string(message.eventType);
        if (message.fromVersion != null && $Object.hasOwnProperty.call(message, "fromVersion") && message.fromVersion !== "")
            writer.uint32(/* id 4, wireType 2 =*/34).string(message.fromVersion);
        if (message.toVersion != null && $Object.hasOwnProperty.call(message, "toVersion") && message.toVersion !== "")
            writer.uint32(/* id 5, wireType 2 =*/42).string(message.toVersion);
        if (message.lastOrderCreateTime != null && $Object.hasOwnProperty.call(message, "lastOrderCreateTime") && (typeof message.lastOrderCreateTime === "object" ? message.lastOrderCreateTime.low || message.lastOrderCreateTime.high : message.lastOrderCreateTime !== 0))
            writer.uint32(/* id 6, wireType 0 =*/48).int64(message.lastOrderCreateTime);
        if (message.$unknowns != null && $Object.hasOwnProperty.call(message, "$unknowns"))
            for (let i = 0; i < message.$unknowns.length; ++i)
                writer.raw(message.$unknowns[i]);
        return writer;
    };

    /**
     * Decodes a PublicAggreDepthsV3Api message from the specified reader or buffer.
     * @function decode
     * @memberof PublicAggreDepthsV3Api
     * @static
     * @param {$protobuf.Reader|Uint8Array} reader Reader or buffer to decode from
     * @param {number} [length] Message length if known beforehand
     * @returns {PublicAggreDepthsV3Api & PublicAggreDepthsV3Api.$Shape} PublicAggreDepthsV3Api
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    PublicAggreDepthsV3Api.decode = function (reader, length, _end, _depth, _target) {
        if (!(reader instanceof $Reader))
            reader = $Reader.create(reader);
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $Reader.recursionLimit)
            throw $Error("max depth exceeded");
        let end, message, value;
        if (length === $undefined)
            end = reader.len;
        else {
            end = reader.pos + length;
            if (end > reader.len)
                throw $RangeError("index out of range");
            length = reader.len;
            reader.len = end;
        }
        message = _target || new $root.PublicAggreDepthsV3Api();
        while (reader.pos < end) {
            let start = reader.pos;
            let tag = reader.tag();
            if (tag === _end) {
                _end = $undefined;
                break;
            }
            let wireType = tag & 7;
            switch (tag >>>= 3) {
            case 1: {
                    if (wireType !== 2)
                        break;
                    if (!(message.asks && message.asks.length))
                        message.asks = [];
                    message.asks.push($root.PublicAggreDepthV3ApiItem.decode(reader, reader.uint32(), $undefined, _depth + 1));
                    continue;
                }
            case 2: {
                    if (wireType !== 2)
                        break;
                    if (!(message.bids && message.bids.length))
                        message.bids = [];
                    message.bids.push($root.PublicAggreDepthV3ApiItem.decode(reader, reader.uint32(), $undefined, _depth + 1));
                    continue;
                }
            case 3: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.eventType = value;
                    else
                        delete message.eventType;
                    continue;
                }
            case 4: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.fromVersion = value;
                    else
                        delete message.fromVersion;
                    continue;
                }
            case 5: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.toVersion = value;
                    else
                        delete message.toVersion;
                    continue;
                }
            case 6: {
                    if (wireType !== 0)
                        break;
                    if (typeof (value = reader.int64()) === "object" ? value.low || value.high : value !== 0)
                        message.lastOrderCreateTime = value;
                    else
                        delete message.lastOrderCreateTime;
                    continue;
                }
            }
            reader.skipType(wireType, _depth, tag);
            if (!reader.discardUnknown) {
                $util.makeProp(message, "$unknowns", false);
                (message.$unknowns || (message.$unknowns = [])).push(reader.raw(start, reader.pos));
            }
        }
        if (length !== $undefined) {
            if (reader.pos !== end)
                throw $RangeError("index out of range");
            reader.len = length;
        }
        if (_end !== $undefined)
            throw $Error("missing end group");
        return message;
    };

    /**
     * Verifies a PublicAggreDepthsV3Api message.
     * @function verify
     * @memberof PublicAggreDepthsV3Api
     * @static
     * @param {Object.<string,*>} message Plain object to verify
     * @returns {string|null} `null` if valid, otherwise the reason why it is not
     */
    PublicAggreDepthsV3Api.verify = function (message, _depth) {
        if (typeof message !== "object" || message === null)
            return "object expected";
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            return "max depth exceeded";
        if (message.asks != null && $Object.hasOwnProperty.call(message, "asks")) {
            if (!$Array.isArray(message.asks))
                return "asks: array expected";
            for (let i = 0; i < message.asks.length; ++i) {
                let error = $root.PublicAggreDepthV3ApiItem.verify(message.asks[i], _depth + 1);
                if (error)
                    return "asks." + error;
            }
        }
        if (message.bids != null && $Object.hasOwnProperty.call(message, "bids")) {
            if (!$Array.isArray(message.bids))
                return "bids: array expected";
            for (let i = 0; i < message.bids.length; ++i) {
                let error = $root.PublicAggreDepthV3ApiItem.verify(message.bids[i], _depth + 1);
                if (error)
                    return "bids." + error;
            }
        }
        if (message.eventType != null && $Object.hasOwnProperty.call(message, "eventType"))
            if (!$util.isString(message.eventType))
                return "eventType: string expected";
        if (message.fromVersion != null && $Object.hasOwnProperty.call(message, "fromVersion"))
            if (!$util.isString(message.fromVersion))
                return "fromVersion: string expected";
        if (message.toVersion != null && $Object.hasOwnProperty.call(message, "toVersion"))
            if (!$util.isString(message.toVersion))
                return "toVersion: string expected";
        if (message.lastOrderCreateTime != null && $Object.hasOwnProperty.call(message, "lastOrderCreateTime"))
            if (!$util.isInteger(message.lastOrderCreateTime) && !(message.lastOrderCreateTime && $util.isInteger(message.lastOrderCreateTime.low) && $util.isInteger(message.lastOrderCreateTime.high)))
                return "lastOrderCreateTime: integer|Long expected";
        return null;
    };

    /**
     * Creates a PublicAggreDepthsV3Api message from a plain object. Also converts values to their respective internal types.
     * @function fromObject
     * @memberof PublicAggreDepthsV3Api
     * @static
     * @param {Object.<string,*>} object Plain object
     * @returns {PublicAggreDepthsV3Api} PublicAggreDepthsV3Api
     */
    PublicAggreDepthsV3Api.fromObject = function (object, _depth) {
        if (object instanceof $root.PublicAggreDepthsV3Api)
            return object;
        if (!$util.isObject(object))
            throw $TypeError(".PublicAggreDepthsV3Api: object expected");
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let message = new $root.PublicAggreDepthsV3Api();
        if (object.asks) {
            if (!$Array.isArray(object.asks))
                throw $TypeError(".PublicAggreDepthsV3Api.asks: array expected");
            message.asks = $Array(object.asks.length);
            for (let i = 0; i < object.asks.length; ++i) {
                if (!$util.isObject(object.asks[i]))
                    throw $TypeError(".PublicAggreDepthsV3Api.asks: object expected");
                message.asks[i] = $root.PublicAggreDepthV3ApiItem.fromObject(object.asks[i], _depth + 1);
            }
        }
        if (object.bids) {
            if (!$Array.isArray(object.bids))
                throw $TypeError(".PublicAggreDepthsV3Api.bids: array expected");
            message.bids = $Array(object.bids.length);
            for (let i = 0; i < object.bids.length; ++i) {
                if (!$util.isObject(object.bids[i]))
                    throw $TypeError(".PublicAggreDepthsV3Api.bids: object expected");
                message.bids[i] = $root.PublicAggreDepthV3ApiItem.fromObject(object.bids[i], _depth + 1);
            }
        }
        if (object.eventType != null)
            if (typeof object.eventType !== "string" || object.eventType.length)
                message.eventType = $String(object.eventType);
        if (object.fromVersion != null)
            if (typeof object.fromVersion !== "string" || object.fromVersion.length)
                message.fromVersion = $String(object.fromVersion);
        if (object.toVersion != null)
            if (typeof object.toVersion !== "string" || object.toVersion.length)
                message.toVersion = $String(object.toVersion);
        if (object.lastOrderCreateTime != null)
            if (typeof object.lastOrderCreateTime === "object" ? object.lastOrderCreateTime.low || object.lastOrderCreateTime.high : $Number(object.lastOrderCreateTime) !== 0)
                if ($util.Long)
                    message.lastOrderCreateTime = $util.Long.fromValue(object.lastOrderCreateTime, false);
                else if (typeof object.lastOrderCreateTime === "string")
                    message.lastOrderCreateTime = $parseInt(object.lastOrderCreateTime, 10);
                else if (typeof object.lastOrderCreateTime === "number")
                    message.lastOrderCreateTime = object.lastOrderCreateTime;
                else if (typeof object.lastOrderCreateTime === "object")
                    message.lastOrderCreateTime = new $util.LongBits(object.lastOrderCreateTime.low >>> 0, object.lastOrderCreateTime.high >>> 0).toNumber();
        return message;
    };

    /**
     * Creates a plain object from a PublicAggreDepthsV3Api message. Also converts values to other types if specified.
     * @function toObject
     * @memberof PublicAggreDepthsV3Api
     * @static
     * @param {PublicAggreDepthsV3Api} message PublicAggreDepthsV3Api
     * @param {$protobuf.IConversionOptions} [options] Conversion options
     * @returns {Object.<string,*>} Plain object
     */
    PublicAggreDepthsV3Api.toObject = function (message, options, _depth) {
        if (!options)
            options = {};
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let object = {};
        if (options.arrays || options.defaults) {
            object.asks = [];
            object.bids = [];
        }
        if (options.defaults) {
            object.eventType = "";
            object.fromVersion = "";
            object.toVersion = "";
            if ($util.Long) {
                let long = new $util.Long(0, 0, false);
                object.lastOrderCreateTime = options.longs === $String ? long.toString() : options.longs === $Number ? long.toNumber() : typeof $BigInt !== "undefined" && options.longs === $BigInt ? long.toBigInt() : long;
            } else
                object.lastOrderCreateTime = options.longs === $String ? "0" : typeof $BigInt !== "undefined" && options.longs === $BigInt ? $BigInt("0") : 0;
        }
        if (message.asks && message.asks.length) {
            object.asks = $Array(message.asks.length);
            for (let j = 0; j < message.asks.length; ++j)
                object.asks[j] = $root.PublicAggreDepthV3ApiItem.toObject(message.asks[j], options, _depth + 1);
        }
        if (message.bids && message.bids.length) {
            object.bids = $Array(message.bids.length);
            for (let j = 0; j < message.bids.length; ++j)
                object.bids[j] = $root.PublicAggreDepthV3ApiItem.toObject(message.bids[j], options, _depth + 1);
        }
        if (message.eventType != null && $Object.hasOwnProperty.call(message, "eventType"))
            object.eventType = message.eventType;
        if (message.fromVersion != null && $Object.hasOwnProperty.call(message, "fromVersion"))
            object.fromVersion = message.fromVersion;
        if (message.toVersion != null && $Object.hasOwnProperty.call(message, "toVersion"))
            object.toVersion = message.toVersion;
        if (message.lastOrderCreateTime != null && $Object.hasOwnProperty.call(message, "lastOrderCreateTime"))
            if (typeof $BigInt !== "undefined" && options.longs === $BigInt)
                object.lastOrderCreateTime = typeof message.lastOrderCreateTime === "number" ? $BigInt(message.lastOrderCreateTime) : $util.Long.fromBits(message.lastOrderCreateTime.low >>> 0, message.lastOrderCreateTime.high >>> 0, false).toBigInt();
            else if (typeof message.lastOrderCreateTime === "number")
                object.lastOrderCreateTime = options.longs === $String ? $String(message.lastOrderCreateTime) : message.lastOrderCreateTime;
            else
                object.lastOrderCreateTime = options.longs === $String ? $util.Long.prototype.toString.call(message.lastOrderCreateTime) : options.longs === $Number ? new $util.LongBits(message.lastOrderCreateTime.low >>> 0, message.lastOrderCreateTime.high >>> 0).toNumber() : message.lastOrderCreateTime;
        return object;
    };

    /**
     * Converts this PublicAggreDepthsV3Api to JSON.
     * @function toJSON
     * @memberof PublicAggreDepthsV3Api
     * @instance
     * @returns {Object.<string,*>} JSON object
     */
    PublicAggreDepthsV3Api.prototype.toJSON = function() {
        return PublicAggreDepthsV3Api.toObject(this, $protobuf.util.toJSONOptions);
    };

    return PublicAggreDepthsV3Api;
})();

export const PublicAggreDepthV3ApiItem = $root.PublicAggreDepthV3ApiItem = (() => {

    /**
     * Properties of a PublicAggreDepthV3ApiItem.
     * @typedef {Object} PublicAggreDepthV3ApiItem.$Properties
     * @property {string|null} [price] PublicAggreDepthV3ApiItem price
     * @property {string|null} [quantity] PublicAggreDepthV3ApiItem quantity
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */

    /**
     * Properties of a PublicAggreDepthV3ApiItem.
     * @exports IPublicAggreDepthV3ApiItem
     * @interface IPublicAggreDepthV3ApiItem
     * @augments PublicAggreDepthV3ApiItem.$Properties
     * @deprecated Use PublicAggreDepthV3ApiItem.$Properties instead.
     */

    /**
     * Shape of a PublicAggreDepthV3ApiItem.
     * @typedef {PublicAggreDepthV3ApiItem.$Properties} PublicAggreDepthV3ApiItem.$Shape
     */

    /**
     * Constructs a new PublicAggreDepthV3ApiItem.
     * @exports PublicAggreDepthV3ApiItem
     * @classdesc Represents a PublicAggreDepthV3ApiItem.
     * @constructor
     * @param {PublicAggreDepthV3ApiItem.$Properties=} [properties] Properties to set
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */
    const PublicAggreDepthV3ApiItem = function (properties) {
        if (properties)
            for (let keys = $Object.keys(properties), i = 0; i < keys.length; ++i)
                if (properties[keys[i]] != null && keys[i] !== "__proto__")
                    this[keys[i]] = properties[keys[i]];
    };

    /**
     * PublicAggreDepthV3ApiItem price.
     * @member {string} price
     * @memberof PublicAggreDepthV3ApiItem
     * @instance
     */
    PublicAggreDepthV3ApiItem.prototype.price = "";

    /**
     * PublicAggreDepthV3ApiItem quantity.
     * @member {string} quantity
     * @memberof PublicAggreDepthV3ApiItem
     * @instance
     */
    PublicAggreDepthV3ApiItem.prototype.quantity = "";

    /**
     * Creates a new PublicAggreDepthV3ApiItem instance using the specified properties.
     * @function create
     * @memberof PublicAggreDepthV3ApiItem
     * @static
     * @param {PublicAggreDepthV3ApiItem.$Properties=} [properties] Properties to set
     * @returns {PublicAggreDepthV3ApiItem} PublicAggreDepthV3ApiItem instance
     * @type {{
     *   (properties: PublicAggreDepthV3ApiItem.$Shape): PublicAggreDepthV3ApiItem & PublicAggreDepthV3ApiItem.$Shape;
     *   (properties?: PublicAggreDepthV3ApiItem.$Properties): PublicAggreDepthV3ApiItem;
     * }}
     */
    PublicAggreDepthV3ApiItem.create = function(properties) {
        return new PublicAggreDepthV3ApiItem(properties);
    };

    /**
     * Encodes the specified PublicAggreDepthV3ApiItem message. Does not implicitly {@link PublicAggreDepthV3ApiItem.verify|verify} messages.
     * @function encode
     * @memberof PublicAggreDepthV3ApiItem
     * @static
     * @param {PublicAggreDepthV3ApiItem.$Properties} message PublicAggreDepthV3ApiItem message or plain object to encode
     * @param {$protobuf.Writer} [writer] Writer to encode to
     * @returns {$protobuf.Writer} Writer
     */
    PublicAggreDepthV3ApiItem.encode = function (message, writer, _depth) {
        if (!writer)
            writer = $Writer.create();
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        if (message.price != null && $Object.hasOwnProperty.call(message, "price") && message.price !== "")
            writer.uint32(/* id 1, wireType 2 =*/10).string(message.price);
        if (message.quantity != null && $Object.hasOwnProperty.call(message, "quantity") && message.quantity !== "")
            writer.uint32(/* id 2, wireType 2 =*/18).string(message.quantity);
        if (message.$unknowns != null && $Object.hasOwnProperty.call(message, "$unknowns"))
            for (let i = 0; i < message.$unknowns.length; ++i)
                writer.raw(message.$unknowns[i]);
        return writer;
    };

    /**
     * Decodes a PublicAggreDepthV3ApiItem message from the specified reader or buffer.
     * @function decode
     * @memberof PublicAggreDepthV3ApiItem
     * @static
     * @param {$protobuf.Reader|Uint8Array} reader Reader or buffer to decode from
     * @param {number} [length] Message length if known beforehand
     * @returns {PublicAggreDepthV3ApiItem & PublicAggreDepthV3ApiItem.$Shape} PublicAggreDepthV3ApiItem
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    PublicAggreDepthV3ApiItem.decode = function (reader, length, _end, _depth, _target) {
        if (!(reader instanceof $Reader))
            reader = $Reader.create(reader);
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $Reader.recursionLimit)
            throw $Error("max depth exceeded");
        let end, message, value;
        if (length === $undefined)
            end = reader.len;
        else {
            end = reader.pos + length;
            if (end > reader.len)
                throw $RangeError("index out of range");
            length = reader.len;
            reader.len = end;
        }
        message = _target || new $root.PublicAggreDepthV3ApiItem();
        while (reader.pos < end) {
            let start = reader.pos;
            let tag = reader.tag();
            if (tag === _end) {
                _end = $undefined;
                break;
            }
            let wireType = tag & 7;
            switch (tag >>>= 3) {
            case 1: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.price = value;
                    else
                        delete message.price;
                    continue;
                }
            case 2: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.quantity = value;
                    else
                        delete message.quantity;
                    continue;
                }
            }
            reader.skipType(wireType, _depth, tag);
            if (!reader.discardUnknown) {
                $util.makeProp(message, "$unknowns", false);
                (message.$unknowns || (message.$unknowns = [])).push(reader.raw(start, reader.pos));
            }
        }
        if (length !== $undefined) {
            if (reader.pos !== end)
                throw $RangeError("index out of range");
            reader.len = length;
        }
        if (_end !== $undefined)
            throw $Error("missing end group");
        return message;
    };

    /**
     * Verifies a PublicAggreDepthV3ApiItem message.
     * @function verify
     * @memberof PublicAggreDepthV3ApiItem
     * @static
     * @param {Object.<string,*>} message Plain object to verify
     * @returns {string|null} `null` if valid, otherwise the reason why it is not
     */
    PublicAggreDepthV3ApiItem.verify = function (message, _depth) {
        if (typeof message !== "object" || message === null)
            return "object expected";
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            return "max depth exceeded";
        if (message.price != null && $Object.hasOwnProperty.call(message, "price"))
            if (!$util.isString(message.price))
                return "price: string expected";
        if (message.quantity != null && $Object.hasOwnProperty.call(message, "quantity"))
            if (!$util.isString(message.quantity))
                return "quantity: string expected";
        return null;
    };

    /**
     * Creates a PublicAggreDepthV3ApiItem message from a plain object. Also converts values to their respective internal types.
     * @function fromObject
     * @memberof PublicAggreDepthV3ApiItem
     * @static
     * @param {Object.<string,*>} object Plain object
     * @returns {PublicAggreDepthV3ApiItem} PublicAggreDepthV3ApiItem
     */
    PublicAggreDepthV3ApiItem.fromObject = function (object, _depth) {
        if (object instanceof $root.PublicAggreDepthV3ApiItem)
            return object;
        if (!$util.isObject(object))
            throw $TypeError(".PublicAggreDepthV3ApiItem: object expected");
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let message = new $root.PublicAggreDepthV3ApiItem();
        if (object.price != null)
            if (typeof object.price !== "string" || object.price.length)
                message.price = $String(object.price);
        if (object.quantity != null)
            if (typeof object.quantity !== "string" || object.quantity.length)
                message.quantity = $String(object.quantity);
        return message;
    };

    /**
     * Creates a plain object from a PublicAggreDepthV3ApiItem message. Also converts values to other types if specified.
     * @function toObject
     * @memberof PublicAggreDepthV3ApiItem
     * @static
     * @param {PublicAggreDepthV3ApiItem} message PublicAggreDepthV3ApiItem
     * @param {$protobuf.IConversionOptions} [options] Conversion options
     * @returns {Object.<string,*>} Plain object
     */
    PublicAggreDepthV3ApiItem.toObject = function (message, options, _depth) {
        if (!options)
            options = {};
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let object = {};
        if (options.defaults) {
            object.price = "";
            object.quantity = "";
        }
        if (message.price != null && $Object.hasOwnProperty.call(message, "price"))
            object.price = message.price;
        if (message.quantity != null && $Object.hasOwnProperty.call(message, "quantity"))
            object.quantity = message.quantity;
        return object;
    };

    /**
     * Converts this PublicAggreDepthV3ApiItem to JSON.
     * @function toJSON
     * @memberof PublicAggreDepthV3ApiItem
     * @instance
     * @returns {Object.<string,*>} JSON object
     */
    PublicAggreDepthV3ApiItem.prototype.toJSON = function() {
        return PublicAggreDepthV3ApiItem.toObject(this, $protobuf.util.toJSONOptions);
    };

    return PublicAggreDepthV3ApiItem;
})();

export const PublicAggreDealsV3Api = $root.PublicAggreDealsV3Api = (() => {

    /**
     * Properties of a PublicAggreDealsV3Api.
     * @typedef {Object} PublicAggreDealsV3Api.$Properties
     * @property {Array.<PublicAggreDealsV3ApiItem.$Properties>|null} [deals] PublicAggreDealsV3Api deals
     * @property {string|null} [eventType] PublicAggreDealsV3Api eventType
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */

    /**
     * Properties of a PublicAggreDealsV3Api.
     * @exports IPublicAggreDealsV3Api
     * @interface IPublicAggreDealsV3Api
     * @augments PublicAggreDealsV3Api.$Properties
     * @deprecated Use PublicAggreDealsV3Api.$Properties instead.
     */

    /**
     * Shape of a PublicAggreDealsV3Api.
     * @typedef {PublicAggreDealsV3Api.$Properties} PublicAggreDealsV3Api.$Shape
     */

    /**
     * Constructs a new PublicAggreDealsV3Api.
     * @exports PublicAggreDealsV3Api
     * @classdesc Represents a PublicAggreDealsV3Api.
     * @constructor
     * @param {PublicAggreDealsV3Api.$Properties=} [properties] Properties to set
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */
    const PublicAggreDealsV3Api = function (properties) {
        this.deals = [];
        if (properties)
            for (let keys = $Object.keys(properties), i = 0; i < keys.length; ++i)
                if (properties[keys[i]] != null && keys[i] !== "__proto__")
                    this[keys[i]] = properties[keys[i]];
    };

    /**
     * PublicAggreDealsV3Api deals.
     * @member {Array.<PublicAggreDealsV3ApiItem.$Properties>} deals
     * @memberof PublicAggreDealsV3Api
     * @instance
     */
    PublicAggreDealsV3Api.prototype.deals = $util.emptyArray;

    /**
     * PublicAggreDealsV3Api eventType.
     * @member {string} eventType
     * @memberof PublicAggreDealsV3Api
     * @instance
     */
    PublicAggreDealsV3Api.prototype.eventType = "";

    /**
     * Creates a new PublicAggreDealsV3Api instance using the specified properties.
     * @function create
     * @memberof PublicAggreDealsV3Api
     * @static
     * @param {PublicAggreDealsV3Api.$Properties=} [properties] Properties to set
     * @returns {PublicAggreDealsV3Api} PublicAggreDealsV3Api instance
     * @type {{
     *   (properties: PublicAggreDealsV3Api.$Shape): PublicAggreDealsV3Api & PublicAggreDealsV3Api.$Shape;
     *   (properties?: PublicAggreDealsV3Api.$Properties): PublicAggreDealsV3Api;
     * }}
     */
    PublicAggreDealsV3Api.create = function(properties) {
        return new PublicAggreDealsV3Api(properties);
    };

    /**
     * Encodes the specified PublicAggreDealsV3Api message. Does not implicitly {@link PublicAggreDealsV3Api.verify|verify} messages.
     * @function encode
     * @memberof PublicAggreDealsV3Api
     * @static
     * @param {PublicAggreDealsV3Api.$Properties} message PublicAggreDealsV3Api message or plain object to encode
     * @param {$protobuf.Writer} [writer] Writer to encode to
     * @returns {$protobuf.Writer} Writer
     */
    PublicAggreDealsV3Api.encode = function (message, writer, _depth) {
        if (!writer)
            writer = $Writer.create();
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        if (message.deals != null && message.deals.length)
            for (let i = 0; i < message.deals.length; ++i)
                $root.PublicAggreDealsV3ApiItem.encode(message.deals[i], writer.uint32(/* id 1, wireType 2 =*/10).fork(), _depth + 1).ldelim();
        if (message.eventType != null && $Object.hasOwnProperty.call(message, "eventType") && message.eventType !== "")
            writer.uint32(/* id 2, wireType 2 =*/18).string(message.eventType);
        if (message.$unknowns != null && $Object.hasOwnProperty.call(message, "$unknowns"))
            for (let i = 0; i < message.$unknowns.length; ++i)
                writer.raw(message.$unknowns[i]);
        return writer;
    };

    /**
     * Decodes a PublicAggreDealsV3Api message from the specified reader or buffer.
     * @function decode
     * @memberof PublicAggreDealsV3Api
     * @static
     * @param {$protobuf.Reader|Uint8Array} reader Reader or buffer to decode from
     * @param {number} [length] Message length if known beforehand
     * @returns {PublicAggreDealsV3Api & PublicAggreDealsV3Api.$Shape} PublicAggreDealsV3Api
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    PublicAggreDealsV3Api.decode = function (reader, length, _end, _depth, _target) {
        if (!(reader instanceof $Reader))
            reader = $Reader.create(reader);
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $Reader.recursionLimit)
            throw $Error("max depth exceeded");
        let end, message, value;
        if (length === $undefined)
            end = reader.len;
        else {
            end = reader.pos + length;
            if (end > reader.len)
                throw $RangeError("index out of range");
            length = reader.len;
            reader.len = end;
        }
        message = _target || new $root.PublicAggreDealsV3Api();
        while (reader.pos < end) {
            let start = reader.pos;
            let tag = reader.tag();
            if (tag === _end) {
                _end = $undefined;
                break;
            }
            let wireType = tag & 7;
            switch (tag >>>= 3) {
            case 1: {
                    if (wireType !== 2)
                        break;
                    if (!(message.deals && message.deals.length))
                        message.deals = [];
                    message.deals.push($root.PublicAggreDealsV3ApiItem.decode(reader, reader.uint32(), $undefined, _depth + 1));
                    continue;
                }
            case 2: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.eventType = value;
                    else
                        delete message.eventType;
                    continue;
                }
            }
            reader.skipType(wireType, _depth, tag);
            if (!reader.discardUnknown) {
                $util.makeProp(message, "$unknowns", false);
                (message.$unknowns || (message.$unknowns = [])).push(reader.raw(start, reader.pos));
            }
        }
        if (length !== $undefined) {
            if (reader.pos !== end)
                throw $RangeError("index out of range");
            reader.len = length;
        }
        if (_end !== $undefined)
            throw $Error("missing end group");
        return message;
    };

    /**
     * Verifies a PublicAggreDealsV3Api message.
     * @function verify
     * @memberof PublicAggreDealsV3Api
     * @static
     * @param {Object.<string,*>} message Plain object to verify
     * @returns {string|null} `null` if valid, otherwise the reason why it is not
     */
    PublicAggreDealsV3Api.verify = function (message, _depth) {
        if (typeof message !== "object" || message === null)
            return "object expected";
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            return "max depth exceeded";
        if (message.deals != null && $Object.hasOwnProperty.call(message, "deals")) {
            if (!$Array.isArray(message.deals))
                return "deals: array expected";
            for (let i = 0; i < message.deals.length; ++i) {
                let error = $root.PublicAggreDealsV3ApiItem.verify(message.deals[i], _depth + 1);
                if (error)
                    return "deals." + error;
            }
        }
        if (message.eventType != null && $Object.hasOwnProperty.call(message, "eventType"))
            if (!$util.isString(message.eventType))
                return "eventType: string expected";
        return null;
    };

    /**
     * Creates a PublicAggreDealsV3Api message from a plain object. Also converts values to their respective internal types.
     * @function fromObject
     * @memberof PublicAggreDealsV3Api
     * @static
     * @param {Object.<string,*>} object Plain object
     * @returns {PublicAggreDealsV3Api} PublicAggreDealsV3Api
     */
    PublicAggreDealsV3Api.fromObject = function (object, _depth) {
        if (object instanceof $root.PublicAggreDealsV3Api)
            return object;
        if (!$util.isObject(object))
            throw $TypeError(".PublicAggreDealsV3Api: object expected");
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let message = new $root.PublicAggreDealsV3Api();
        if (object.deals) {
            if (!$Array.isArray(object.deals))
                throw $TypeError(".PublicAggreDealsV3Api.deals: array expected");
            message.deals = $Array(object.deals.length);
            for (let i = 0; i < object.deals.length; ++i) {
                if (!$util.isObject(object.deals[i]))
                    throw $TypeError(".PublicAggreDealsV3Api.deals: object expected");
                message.deals[i] = $root.PublicAggreDealsV3ApiItem.fromObject(object.deals[i], _depth + 1);
            }
        }
        if (object.eventType != null)
            if (typeof object.eventType !== "string" || object.eventType.length)
                message.eventType = $String(object.eventType);
        return message;
    };

    /**
     * Creates a plain object from a PublicAggreDealsV3Api message. Also converts values to other types if specified.
     * @function toObject
     * @memberof PublicAggreDealsV3Api
     * @static
     * @param {PublicAggreDealsV3Api} message PublicAggreDealsV3Api
     * @param {$protobuf.IConversionOptions} [options] Conversion options
     * @returns {Object.<string,*>} Plain object
     */
    PublicAggreDealsV3Api.toObject = function (message, options, _depth) {
        if (!options)
            options = {};
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let object = {};
        if (options.arrays || options.defaults)
            object.deals = [];
        if (options.defaults)
            object.eventType = "";
        if (message.deals && message.deals.length) {
            object.deals = $Array(message.deals.length);
            for (let j = 0; j < message.deals.length; ++j)
                object.deals[j] = $root.PublicAggreDealsV3ApiItem.toObject(message.deals[j], options, _depth + 1);
        }
        if (message.eventType != null && $Object.hasOwnProperty.call(message, "eventType"))
            object.eventType = message.eventType;
        return object;
    };

    /**
     * Converts this PublicAggreDealsV3Api to JSON.
     * @function toJSON
     * @memberof PublicAggreDealsV3Api
     * @instance
     * @returns {Object.<string,*>} JSON object
     */
    PublicAggreDealsV3Api.prototype.toJSON = function() {
        return PublicAggreDealsV3Api.toObject(this, $protobuf.util.toJSONOptions);
    };

    return PublicAggreDealsV3Api;
})();

export const PublicAggreDealsV3ApiItem = $root.PublicAggreDealsV3ApiItem = (() => {

    /**
     * Properties of a PublicAggreDealsV3ApiItem.
     * @typedef {Object} PublicAggreDealsV3ApiItem.$Properties
     * @property {string|null} [price] PublicAggreDealsV3ApiItem price
     * @property {string|null} [quantity] PublicAggreDealsV3ApiItem quantity
     * @property {number|null} [tradeType] PublicAggreDealsV3ApiItem tradeType
     * @property {number|null} [time] PublicAggreDealsV3ApiItem time
     * @property {string|null} [tradeId] PublicAggreDealsV3ApiItem tradeId
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */

    /**
     * Properties of a PublicAggreDealsV3ApiItem.
     * @exports IPublicAggreDealsV3ApiItem
     * @interface IPublicAggreDealsV3ApiItem
     * @augments PublicAggreDealsV3ApiItem.$Properties
     * @deprecated Use PublicAggreDealsV3ApiItem.$Properties instead.
     */

    /**
     * Shape of a PublicAggreDealsV3ApiItem.
     * @typedef {PublicAggreDealsV3ApiItem.$Properties} PublicAggreDealsV3ApiItem.$Shape
     */

    /**
     * Constructs a new PublicAggreDealsV3ApiItem.
     * @exports PublicAggreDealsV3ApiItem
     * @classdesc Represents a PublicAggreDealsV3ApiItem.
     * @constructor
     * @param {PublicAggreDealsV3ApiItem.$Properties=} [properties] Properties to set
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */
    const PublicAggreDealsV3ApiItem = function (properties) {
        if (properties)
            for (let keys = $Object.keys(properties), i = 0; i < keys.length; ++i)
                if (properties[keys[i]] != null && keys[i] !== "__proto__")
                    this[keys[i]] = properties[keys[i]];
    };

    /**
     * PublicAggreDealsV3ApiItem price.
     * @member {string} price
     * @memberof PublicAggreDealsV3ApiItem
     * @instance
     */
    PublicAggreDealsV3ApiItem.prototype.price = "";

    /**
     * PublicAggreDealsV3ApiItem quantity.
     * @member {string} quantity
     * @memberof PublicAggreDealsV3ApiItem
     * @instance
     */
    PublicAggreDealsV3ApiItem.prototype.quantity = "";

    /**
     * PublicAggreDealsV3ApiItem tradeType.
     * @member {number} tradeType
     * @memberof PublicAggreDealsV3ApiItem
     * @instance
     */
    PublicAggreDealsV3ApiItem.prototype.tradeType = 0;

    /**
     * PublicAggreDealsV3ApiItem time.
     * @member {number} time
     * @memberof PublicAggreDealsV3ApiItem
     * @instance
     */
    PublicAggreDealsV3ApiItem.prototype.time = $util.Long ? $util.Long.fromBits(0,0,false) : 0;

    /**
     * PublicAggreDealsV3ApiItem tradeId.
     * @member {string} tradeId
     * @memberof PublicAggreDealsV3ApiItem
     * @instance
     */
    PublicAggreDealsV3ApiItem.prototype.tradeId = "";

    /**
     * Creates a new PublicAggreDealsV3ApiItem instance using the specified properties.
     * @function create
     * @memberof PublicAggreDealsV3ApiItem
     * @static
     * @param {PublicAggreDealsV3ApiItem.$Properties=} [properties] Properties to set
     * @returns {PublicAggreDealsV3ApiItem} PublicAggreDealsV3ApiItem instance
     * @type {{
     *   (properties: PublicAggreDealsV3ApiItem.$Shape): PublicAggreDealsV3ApiItem & PublicAggreDealsV3ApiItem.$Shape;
     *   (properties?: PublicAggreDealsV3ApiItem.$Properties): PublicAggreDealsV3ApiItem;
     * }}
     */
    PublicAggreDealsV3ApiItem.create = function(properties) {
        return new PublicAggreDealsV3ApiItem(properties);
    };

    /**
     * Encodes the specified PublicAggreDealsV3ApiItem message. Does not implicitly {@link PublicAggreDealsV3ApiItem.verify|verify} messages.
     * @function encode
     * @memberof PublicAggreDealsV3ApiItem
     * @static
     * @param {PublicAggreDealsV3ApiItem.$Properties} message PublicAggreDealsV3ApiItem message or plain object to encode
     * @param {$protobuf.Writer} [writer] Writer to encode to
     * @returns {$protobuf.Writer} Writer
     */
    PublicAggreDealsV3ApiItem.encode = function (message, writer, _depth) {
        if (!writer)
            writer = $Writer.create();
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        if (message.price != null && $Object.hasOwnProperty.call(message, "price") && message.price !== "")
            writer.uint32(/* id 1, wireType 2 =*/10).string(message.price);
        if (message.quantity != null && $Object.hasOwnProperty.call(message, "quantity") && message.quantity !== "")
            writer.uint32(/* id 2, wireType 2 =*/18).string(message.quantity);
        if (message.tradeType != null && $Object.hasOwnProperty.call(message, "tradeType") && message.tradeType !== 0)
            writer.uint32(/* id 3, wireType 0 =*/24).int32(message.tradeType);
        if (message.time != null && $Object.hasOwnProperty.call(message, "time") && (typeof message.time === "object" ? message.time.low || message.time.high : message.time !== 0))
            writer.uint32(/* id 4, wireType 0 =*/32).int64(message.time);
        if (message.tradeId != null && $Object.hasOwnProperty.call(message, "tradeId") && message.tradeId !== "")
            writer.uint32(/* id 5, wireType 2 =*/42).string(message.tradeId);
        if (message.$unknowns != null && $Object.hasOwnProperty.call(message, "$unknowns"))
            for (let i = 0; i < message.$unknowns.length; ++i)
                writer.raw(message.$unknowns[i]);
        return writer;
    };

    /**
     * Decodes a PublicAggreDealsV3ApiItem message from the specified reader or buffer.
     * @function decode
     * @memberof PublicAggreDealsV3ApiItem
     * @static
     * @param {$protobuf.Reader|Uint8Array} reader Reader or buffer to decode from
     * @param {number} [length] Message length if known beforehand
     * @returns {PublicAggreDealsV3ApiItem & PublicAggreDealsV3ApiItem.$Shape} PublicAggreDealsV3ApiItem
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    PublicAggreDealsV3ApiItem.decode = function (reader, length, _end, _depth, _target) {
        if (!(reader instanceof $Reader))
            reader = $Reader.create(reader);
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $Reader.recursionLimit)
            throw $Error("max depth exceeded");
        let end, message, value;
        if (length === $undefined)
            end = reader.len;
        else {
            end = reader.pos + length;
            if (end > reader.len)
                throw $RangeError("index out of range");
            length = reader.len;
            reader.len = end;
        }
        message = _target || new $root.PublicAggreDealsV3ApiItem();
        while (reader.pos < end) {
            let start = reader.pos;
            let tag = reader.tag();
            if (tag === _end) {
                _end = $undefined;
                break;
            }
            let wireType = tag & 7;
            switch (tag >>>= 3) {
            case 1: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.price = value;
                    else
                        delete message.price;
                    continue;
                }
            case 2: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.quantity = value;
                    else
                        delete message.quantity;
                    continue;
                }
            case 3: {
                    if (wireType !== 0)
                        break;
                    if (value = reader.int32())
                        message.tradeType = value;
                    else
                        delete message.tradeType;
                    continue;
                }
            case 4: {
                    if (wireType !== 0)
                        break;
                    if (typeof (value = reader.int64()) === "object" ? value.low || value.high : value !== 0)
                        message.time = value;
                    else
                        delete message.time;
                    continue;
                }
            case 5: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.tradeId = value;
                    else
                        delete message.tradeId;
                    continue;
                }
            }
            reader.skipType(wireType, _depth, tag);
            if (!reader.discardUnknown) {
                $util.makeProp(message, "$unknowns", false);
                (message.$unknowns || (message.$unknowns = [])).push(reader.raw(start, reader.pos));
            }
        }
        if (length !== $undefined) {
            if (reader.pos !== end)
                throw $RangeError("index out of range");
            reader.len = length;
        }
        if (_end !== $undefined)
            throw $Error("missing end group");
        return message;
    };

    /**
     * Verifies a PublicAggreDealsV3ApiItem message.
     * @function verify
     * @memberof PublicAggreDealsV3ApiItem
     * @static
     * @param {Object.<string,*>} message Plain object to verify
     * @returns {string|null} `null` if valid, otherwise the reason why it is not
     */
    PublicAggreDealsV3ApiItem.verify = function (message, _depth) {
        if (typeof message !== "object" || message === null)
            return "object expected";
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            return "max depth exceeded";
        if (message.price != null && $Object.hasOwnProperty.call(message, "price"))
            if (!$util.isString(message.price))
                return "price: string expected";
        if (message.quantity != null && $Object.hasOwnProperty.call(message, "quantity"))
            if (!$util.isString(message.quantity))
                return "quantity: string expected";
        if (message.tradeType != null && $Object.hasOwnProperty.call(message, "tradeType"))
            if (!$util.isInteger(message.tradeType))
                return "tradeType: integer expected";
        if (message.time != null && $Object.hasOwnProperty.call(message, "time"))
            if (!$util.isInteger(message.time) && !(message.time && $util.isInteger(message.time.low) && $util.isInteger(message.time.high)))
                return "time: integer|Long expected";
        if (message.tradeId != null && $Object.hasOwnProperty.call(message, "tradeId"))
            if (!$util.isString(message.tradeId))
                return "tradeId: string expected";
        return null;
    };

    /**
     * Creates a PublicAggreDealsV3ApiItem message from a plain object. Also converts values to their respective internal types.
     * @function fromObject
     * @memberof PublicAggreDealsV3ApiItem
     * @static
     * @param {Object.<string,*>} object Plain object
     * @returns {PublicAggreDealsV3ApiItem} PublicAggreDealsV3ApiItem
     */
    PublicAggreDealsV3ApiItem.fromObject = function (object, _depth) {
        if (object instanceof $root.PublicAggreDealsV3ApiItem)
            return object;
        if (!$util.isObject(object))
            throw $TypeError(".PublicAggreDealsV3ApiItem: object expected");
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let message = new $root.PublicAggreDealsV3ApiItem();
        if (object.price != null)
            if (typeof object.price !== "string" || object.price.length)
                message.price = $String(object.price);
        if (object.quantity != null)
            if (typeof object.quantity !== "string" || object.quantity.length)
                message.quantity = $String(object.quantity);
        if (object.tradeType != null)
            if ($Number(object.tradeType) !== 0)
                message.tradeType = object.tradeType | 0;
        if (object.time != null)
            if (typeof object.time === "object" ? object.time.low || object.time.high : $Number(object.time) !== 0)
                if ($util.Long)
                    message.time = $util.Long.fromValue(object.time, false);
                else if (typeof object.time === "string")
                    message.time = $parseInt(object.time, 10);
                else if (typeof object.time === "number")
                    message.time = object.time;
                else if (typeof object.time === "object")
                    message.time = new $util.LongBits(object.time.low >>> 0, object.time.high >>> 0).toNumber();
        if (object.tradeId != null)
            if (typeof object.tradeId !== "string" || object.tradeId.length)
                message.tradeId = $String(object.tradeId);
        return message;
    };

    /**
     * Creates a plain object from a PublicAggreDealsV3ApiItem message. Also converts values to other types if specified.
     * @function toObject
     * @memberof PublicAggreDealsV3ApiItem
     * @static
     * @param {PublicAggreDealsV3ApiItem} message PublicAggreDealsV3ApiItem
     * @param {$protobuf.IConversionOptions} [options] Conversion options
     * @returns {Object.<string,*>} Plain object
     */
    PublicAggreDealsV3ApiItem.toObject = function (message, options, _depth) {
        if (!options)
            options = {};
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let object = {};
        if (options.defaults) {
            object.price = "";
            object.quantity = "";
            object.tradeType = 0;
            if ($util.Long) {
                let long = new $util.Long(0, 0, false);
                object.time = options.longs === $String ? long.toString() : options.longs === $Number ? long.toNumber() : typeof $BigInt !== "undefined" && options.longs === $BigInt ? long.toBigInt() : long;
            } else
                object.time = options.longs === $String ? "0" : typeof $BigInt !== "undefined" && options.longs === $BigInt ? $BigInt("0") : 0;
            object.tradeId = "";
        }
        if (message.price != null && $Object.hasOwnProperty.call(message, "price"))
            object.price = message.price;
        if (message.quantity != null && $Object.hasOwnProperty.call(message, "quantity"))
            object.quantity = message.quantity;
        if (message.tradeType != null && $Object.hasOwnProperty.call(message, "tradeType"))
            object.tradeType = message.tradeType;
        if (message.time != null && $Object.hasOwnProperty.call(message, "time"))
            if (typeof $BigInt !== "undefined" && options.longs === $BigInt)
                object.time = typeof message.time === "number" ? $BigInt(message.time) : $util.Long.fromBits(message.time.low >>> 0, message.time.high >>> 0, false).toBigInt();
            else if (typeof message.time === "number")
                object.time = options.longs === $String ? $String(message.time) : message.time;
            else
                object.time = options.longs === $String ? $util.Long.prototype.toString.call(message.time) : options.longs === $Number ? new $util.LongBits(message.time.low >>> 0, message.time.high >>> 0).toNumber() : message.time;
        if (message.tradeId != null && $Object.hasOwnProperty.call(message, "tradeId"))
            object.tradeId = message.tradeId;
        return object;
    };

    /**
     * Converts this PublicAggreDealsV3ApiItem to JSON.
     * @function toJSON
     * @memberof PublicAggreDealsV3ApiItem
     * @instance
     * @returns {Object.<string,*>} JSON object
     */
    PublicAggreDealsV3ApiItem.prototype.toJSON = function() {
        return PublicAggreDealsV3ApiItem.toObject(this, $protobuf.util.toJSONOptions);
    };

    return PublicAggreDealsV3ApiItem;
})();

export const PublicAggreBookTickerV3Api = $root.PublicAggreBookTickerV3Api = (() => {

    /**
     * Properties of a PublicAggreBookTickerV3Api.
     * @typedef {Object} PublicAggreBookTickerV3Api.$Properties
     * @property {string|null} [bidPrice] PublicAggreBookTickerV3Api bidPrice
     * @property {string|null} [bidQuantity] PublicAggreBookTickerV3Api bidQuantity
     * @property {string|null} [askPrice] PublicAggreBookTickerV3Api askPrice
     * @property {string|null} [askQuantity] PublicAggreBookTickerV3Api askQuantity
     * @property {string|null} [version] PublicAggreBookTickerV3Api version
     * @property {number|null} [lastOrderCreateTime] PublicAggreBookTickerV3Api lastOrderCreateTime
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */

    /**
     * Properties of a PublicAggreBookTickerV3Api.
     * @exports IPublicAggreBookTickerV3Api
     * @interface IPublicAggreBookTickerV3Api
     * @augments PublicAggreBookTickerV3Api.$Properties
     * @deprecated Use PublicAggreBookTickerV3Api.$Properties instead.
     */

    /**
     * Shape of a PublicAggreBookTickerV3Api.
     * @typedef {PublicAggreBookTickerV3Api.$Properties} PublicAggreBookTickerV3Api.$Shape
     */

    /**
     * Constructs a new PublicAggreBookTickerV3Api.
     * @exports PublicAggreBookTickerV3Api
     * @classdesc Represents a PublicAggreBookTickerV3Api.
     * @constructor
     * @param {PublicAggreBookTickerV3Api.$Properties=} [properties] Properties to set
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */
    const PublicAggreBookTickerV3Api = function (properties) {
        if (properties)
            for (let keys = $Object.keys(properties), i = 0; i < keys.length; ++i)
                if (properties[keys[i]] != null && keys[i] !== "__proto__")
                    this[keys[i]] = properties[keys[i]];
    };

    /**
     * PublicAggreBookTickerV3Api bidPrice.
     * @member {string} bidPrice
     * @memberof PublicAggreBookTickerV3Api
     * @instance
     */
    PublicAggreBookTickerV3Api.prototype.bidPrice = "";

    /**
     * PublicAggreBookTickerV3Api bidQuantity.
     * @member {string} bidQuantity
     * @memberof PublicAggreBookTickerV3Api
     * @instance
     */
    PublicAggreBookTickerV3Api.prototype.bidQuantity = "";

    /**
     * PublicAggreBookTickerV3Api askPrice.
     * @member {string} askPrice
     * @memberof PublicAggreBookTickerV3Api
     * @instance
     */
    PublicAggreBookTickerV3Api.prototype.askPrice = "";

    /**
     * PublicAggreBookTickerV3Api askQuantity.
     * @member {string} askQuantity
     * @memberof PublicAggreBookTickerV3Api
     * @instance
     */
    PublicAggreBookTickerV3Api.prototype.askQuantity = "";

    /**
     * PublicAggreBookTickerV3Api version.
     * @member {string} version
     * @memberof PublicAggreBookTickerV3Api
     * @instance
     */
    PublicAggreBookTickerV3Api.prototype.version = "";

    /**
     * PublicAggreBookTickerV3Api lastOrderCreateTime.
     * @member {number} lastOrderCreateTime
     * @memberof PublicAggreBookTickerV3Api
     * @instance
     */
    PublicAggreBookTickerV3Api.prototype.lastOrderCreateTime = $util.Long ? $util.Long.fromBits(0,0,false) : 0;

    /**
     * Creates a new PublicAggreBookTickerV3Api instance using the specified properties.
     * @function create
     * @memberof PublicAggreBookTickerV3Api
     * @static
     * @param {PublicAggreBookTickerV3Api.$Properties=} [properties] Properties to set
     * @returns {PublicAggreBookTickerV3Api} PublicAggreBookTickerV3Api instance
     * @type {{
     *   (properties: PublicAggreBookTickerV3Api.$Shape): PublicAggreBookTickerV3Api & PublicAggreBookTickerV3Api.$Shape;
     *   (properties?: PublicAggreBookTickerV3Api.$Properties): PublicAggreBookTickerV3Api;
     * }}
     */
    PublicAggreBookTickerV3Api.create = function(properties) {
        return new PublicAggreBookTickerV3Api(properties);
    };

    /**
     * Encodes the specified PublicAggreBookTickerV3Api message. Does not implicitly {@link PublicAggreBookTickerV3Api.verify|verify} messages.
     * @function encode
     * @memberof PublicAggreBookTickerV3Api
     * @static
     * @param {PublicAggreBookTickerV3Api.$Properties} message PublicAggreBookTickerV3Api message or plain object to encode
     * @param {$protobuf.Writer} [writer] Writer to encode to
     * @returns {$protobuf.Writer} Writer
     */
    PublicAggreBookTickerV3Api.encode = function (message, writer, _depth) {
        if (!writer)
            writer = $Writer.create();
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        if (message.bidPrice != null && $Object.hasOwnProperty.call(message, "bidPrice") && message.bidPrice !== "")
            writer.uint32(/* id 1, wireType 2 =*/10).string(message.bidPrice);
        if (message.bidQuantity != null && $Object.hasOwnProperty.call(message, "bidQuantity") && message.bidQuantity !== "")
            writer.uint32(/* id 2, wireType 2 =*/18).string(message.bidQuantity);
        if (message.askPrice != null && $Object.hasOwnProperty.call(message, "askPrice") && message.askPrice !== "")
            writer.uint32(/* id 3, wireType 2 =*/26).string(message.askPrice);
        if (message.askQuantity != null && $Object.hasOwnProperty.call(message, "askQuantity") && message.askQuantity !== "")
            writer.uint32(/* id 4, wireType 2 =*/34).string(message.askQuantity);
        if (message.version != null && $Object.hasOwnProperty.call(message, "version") && message.version !== "")
            writer.uint32(/* id 5, wireType 2 =*/42).string(message.version);
        if (message.lastOrderCreateTime != null && $Object.hasOwnProperty.call(message, "lastOrderCreateTime") && (typeof message.lastOrderCreateTime === "object" ? message.lastOrderCreateTime.low || message.lastOrderCreateTime.high : message.lastOrderCreateTime !== 0))
            writer.uint32(/* id 6, wireType 0 =*/48).int64(message.lastOrderCreateTime);
        if (message.$unknowns != null && $Object.hasOwnProperty.call(message, "$unknowns"))
            for (let i = 0; i < message.$unknowns.length; ++i)
                writer.raw(message.$unknowns[i]);
        return writer;
    };

    /**
     * Decodes a PublicAggreBookTickerV3Api message from the specified reader or buffer.
     * @function decode
     * @memberof PublicAggreBookTickerV3Api
     * @static
     * @param {$protobuf.Reader|Uint8Array} reader Reader or buffer to decode from
     * @param {number} [length] Message length if known beforehand
     * @returns {PublicAggreBookTickerV3Api & PublicAggreBookTickerV3Api.$Shape} PublicAggreBookTickerV3Api
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    PublicAggreBookTickerV3Api.decode = function (reader, length, _end, _depth, _target) {
        if (!(reader instanceof $Reader))
            reader = $Reader.create(reader);
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $Reader.recursionLimit)
            throw $Error("max depth exceeded");
        let end, message, value;
        if (length === $undefined)
            end = reader.len;
        else {
            end = reader.pos + length;
            if (end > reader.len)
                throw $RangeError("index out of range");
            length = reader.len;
            reader.len = end;
        }
        message = _target || new $root.PublicAggreBookTickerV3Api();
        while (reader.pos < end) {
            let start = reader.pos;
            let tag = reader.tag();
            if (tag === _end) {
                _end = $undefined;
                break;
            }
            let wireType = tag & 7;
            switch (tag >>>= 3) {
            case 1: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.bidPrice = value;
                    else
                        delete message.bidPrice;
                    continue;
                }
            case 2: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.bidQuantity = value;
                    else
                        delete message.bidQuantity;
                    continue;
                }
            case 3: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.askPrice = value;
                    else
                        delete message.askPrice;
                    continue;
                }
            case 4: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.askQuantity = value;
                    else
                        delete message.askQuantity;
                    continue;
                }
            case 5: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.version = value;
                    else
                        delete message.version;
                    continue;
                }
            case 6: {
                    if (wireType !== 0)
                        break;
                    if (typeof (value = reader.int64()) === "object" ? value.low || value.high : value !== 0)
                        message.lastOrderCreateTime = value;
                    else
                        delete message.lastOrderCreateTime;
                    continue;
                }
            }
            reader.skipType(wireType, _depth, tag);
            if (!reader.discardUnknown) {
                $util.makeProp(message, "$unknowns", false);
                (message.$unknowns || (message.$unknowns = [])).push(reader.raw(start, reader.pos));
            }
        }
        if (length !== $undefined) {
            if (reader.pos !== end)
                throw $RangeError("index out of range");
            reader.len = length;
        }
        if (_end !== $undefined)
            throw $Error("missing end group");
        return message;
    };

    /**
     * Verifies a PublicAggreBookTickerV3Api message.
     * @function verify
     * @memberof PublicAggreBookTickerV3Api
     * @static
     * @param {Object.<string,*>} message Plain object to verify
     * @returns {string|null} `null` if valid, otherwise the reason why it is not
     */
    PublicAggreBookTickerV3Api.verify = function (message, _depth) {
        if (typeof message !== "object" || message === null)
            return "object expected";
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            return "max depth exceeded";
        if (message.bidPrice != null && $Object.hasOwnProperty.call(message, "bidPrice"))
            if (!$util.isString(message.bidPrice))
                return "bidPrice: string expected";
        if (message.bidQuantity != null && $Object.hasOwnProperty.call(message, "bidQuantity"))
            if (!$util.isString(message.bidQuantity))
                return "bidQuantity: string expected";
        if (message.askPrice != null && $Object.hasOwnProperty.call(message, "askPrice"))
            if (!$util.isString(message.askPrice))
                return "askPrice: string expected";
        if (message.askQuantity != null && $Object.hasOwnProperty.call(message, "askQuantity"))
            if (!$util.isString(message.askQuantity))
                return "askQuantity: string expected";
        if (message.version != null && $Object.hasOwnProperty.call(message, "version"))
            if (!$util.isString(message.version))
                return "version: string expected";
        if (message.lastOrderCreateTime != null && $Object.hasOwnProperty.call(message, "lastOrderCreateTime"))
            if (!$util.isInteger(message.lastOrderCreateTime) && !(message.lastOrderCreateTime && $util.isInteger(message.lastOrderCreateTime.low) && $util.isInteger(message.lastOrderCreateTime.high)))
                return "lastOrderCreateTime: integer|Long expected";
        return null;
    };

    /**
     * Creates a PublicAggreBookTickerV3Api message from a plain object. Also converts values to their respective internal types.
     * @function fromObject
     * @memberof PublicAggreBookTickerV3Api
     * @static
     * @param {Object.<string,*>} object Plain object
     * @returns {PublicAggreBookTickerV3Api} PublicAggreBookTickerV3Api
     */
    PublicAggreBookTickerV3Api.fromObject = function (object, _depth) {
        if (object instanceof $root.PublicAggreBookTickerV3Api)
            return object;
        if (!$util.isObject(object))
            throw $TypeError(".PublicAggreBookTickerV3Api: object expected");
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let message = new $root.PublicAggreBookTickerV3Api();
        if (object.bidPrice != null)
            if (typeof object.bidPrice !== "string" || object.bidPrice.length)
                message.bidPrice = $String(object.bidPrice);
        if (object.bidQuantity != null)
            if (typeof object.bidQuantity !== "string" || object.bidQuantity.length)
                message.bidQuantity = $String(object.bidQuantity);
        if (object.askPrice != null)
            if (typeof object.askPrice !== "string" || object.askPrice.length)
                message.askPrice = $String(object.askPrice);
        if (object.askQuantity != null)
            if (typeof object.askQuantity !== "string" || object.askQuantity.length)
                message.askQuantity = $String(object.askQuantity);
        if (object.version != null)
            if (typeof object.version !== "string" || object.version.length)
                message.version = $String(object.version);
        if (object.lastOrderCreateTime != null)
            if (typeof object.lastOrderCreateTime === "object" ? object.lastOrderCreateTime.low || object.lastOrderCreateTime.high : $Number(object.lastOrderCreateTime) !== 0)
                if ($util.Long)
                    message.lastOrderCreateTime = $util.Long.fromValue(object.lastOrderCreateTime, false);
                else if (typeof object.lastOrderCreateTime === "string")
                    message.lastOrderCreateTime = $parseInt(object.lastOrderCreateTime, 10);
                else if (typeof object.lastOrderCreateTime === "number")
                    message.lastOrderCreateTime = object.lastOrderCreateTime;
                else if (typeof object.lastOrderCreateTime === "object")
                    message.lastOrderCreateTime = new $util.LongBits(object.lastOrderCreateTime.low >>> 0, object.lastOrderCreateTime.high >>> 0).toNumber();
        return message;
    };

    /**
     * Creates a plain object from a PublicAggreBookTickerV3Api message. Also converts values to other types if specified.
     * @function toObject
     * @memberof PublicAggreBookTickerV3Api
     * @static
     * @param {PublicAggreBookTickerV3Api} message PublicAggreBookTickerV3Api
     * @param {$protobuf.IConversionOptions} [options] Conversion options
     * @returns {Object.<string,*>} Plain object
     */
    PublicAggreBookTickerV3Api.toObject = function (message, options, _depth) {
        if (!options)
            options = {};
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let object = {};
        if (options.defaults) {
            object.bidPrice = "";
            object.bidQuantity = "";
            object.askPrice = "";
            object.askQuantity = "";
            object.version = "";
            if ($util.Long) {
                let long = new $util.Long(0, 0, false);
                object.lastOrderCreateTime = options.longs === $String ? long.toString() : options.longs === $Number ? long.toNumber() : typeof $BigInt !== "undefined" && options.longs === $BigInt ? long.toBigInt() : long;
            } else
                object.lastOrderCreateTime = options.longs === $String ? "0" : typeof $BigInt !== "undefined" && options.longs === $BigInt ? $BigInt("0") : 0;
        }
        if (message.bidPrice != null && $Object.hasOwnProperty.call(message, "bidPrice"))
            object.bidPrice = message.bidPrice;
        if (message.bidQuantity != null && $Object.hasOwnProperty.call(message, "bidQuantity"))
            object.bidQuantity = message.bidQuantity;
        if (message.askPrice != null && $Object.hasOwnProperty.call(message, "askPrice"))
            object.askPrice = message.askPrice;
        if (message.askQuantity != null && $Object.hasOwnProperty.call(message, "askQuantity"))
            object.askQuantity = message.askQuantity;
        if (message.version != null && $Object.hasOwnProperty.call(message, "version"))
            object.version = message.version;
        if (message.lastOrderCreateTime != null && $Object.hasOwnProperty.call(message, "lastOrderCreateTime"))
            if (typeof $BigInt !== "undefined" && options.longs === $BigInt)
                object.lastOrderCreateTime = typeof message.lastOrderCreateTime === "number" ? $BigInt(message.lastOrderCreateTime) : $util.Long.fromBits(message.lastOrderCreateTime.low >>> 0, message.lastOrderCreateTime.high >>> 0, false).toBigInt();
            else if (typeof message.lastOrderCreateTime === "number")
                object.lastOrderCreateTime = options.longs === $String ? $String(message.lastOrderCreateTime) : message.lastOrderCreateTime;
            else
                object.lastOrderCreateTime = options.longs === $String ? $util.Long.prototype.toString.call(message.lastOrderCreateTime) : options.longs === $Number ? new $util.LongBits(message.lastOrderCreateTime.low >>> 0, message.lastOrderCreateTime.high >>> 0).toNumber() : message.lastOrderCreateTime;
        return object;
    };

    /**
     * Converts this PublicAggreBookTickerV3Api to JSON.
     * @function toJSON
     * @memberof PublicAggreBookTickerV3Api
     * @instance
     * @returns {Object.<string,*>} JSON object
     */
    PublicAggreBookTickerV3Api.prototype.toJSON = function() {
        return PublicAggreBookTickerV3Api.toObject(this, $protobuf.util.toJSONOptions);
    };

    return PublicAggreBookTickerV3Api;
})();

export const PrivateDealsV3Api = $root.PrivateDealsV3Api = (() => {

    /**
     * Properties of a PrivateDealsV3Api.
     * @typedef {Object} PrivateDealsV3Api.$Properties
     * @property {string|null} [price] PrivateDealsV3Api price
     * @property {string|null} [quantity] PrivateDealsV3Api quantity
     * @property {string|null} [amount] PrivateDealsV3Api amount
     * @property {number|null} [tradeType] PrivateDealsV3Api tradeType
     * @property {boolean|null} [isMaker] PrivateDealsV3Api isMaker
     * @property {boolean|null} [isSelfTrade] PrivateDealsV3Api isSelfTrade
     * @property {string|null} [tradeId] PrivateDealsV3Api tradeId
     * @property {string|null} [clientOrderId] PrivateDealsV3Api clientOrderId
     * @property {string|null} [orderId] PrivateDealsV3Api orderId
     * @property {string|null} [feeAmount] PrivateDealsV3Api feeAmount
     * @property {string|null} [feeCurrency] PrivateDealsV3Api feeCurrency
     * @property {number|null} [time] PrivateDealsV3Api time
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */

    /**
     * Properties of a PrivateDealsV3Api.
     * @exports IPrivateDealsV3Api
     * @interface IPrivateDealsV3Api
     * @augments PrivateDealsV3Api.$Properties
     * @deprecated Use PrivateDealsV3Api.$Properties instead.
     */

    /**
     * Shape of a PrivateDealsV3Api.
     * @typedef {PrivateDealsV3Api.$Properties} PrivateDealsV3Api.$Shape
     */

    /**
     * Constructs a new PrivateDealsV3Api.
     * @exports PrivateDealsV3Api
     * @classdesc Represents a PrivateDealsV3Api.
     * @constructor
     * @param {PrivateDealsV3Api.$Properties=} [properties] Properties to set
     * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
     */
    const PrivateDealsV3Api = function (properties) {
        if (properties)
            for (let keys = $Object.keys(properties), i = 0; i < keys.length; ++i)
                if (properties[keys[i]] != null && keys[i] !== "__proto__")
                    this[keys[i]] = properties[keys[i]];
    };

    /**
     * PrivateDealsV3Api price.
     * @member {string} price
     * @memberof PrivateDealsV3Api
     * @instance
     */
    PrivateDealsV3Api.prototype.price = "";

    /**
     * PrivateDealsV3Api quantity.
     * @member {string} quantity
     * @memberof PrivateDealsV3Api
     * @instance
     */
    PrivateDealsV3Api.prototype.quantity = "";

    /**
     * PrivateDealsV3Api amount.
     * @member {string} amount
     * @memberof PrivateDealsV3Api
     * @instance
     */
    PrivateDealsV3Api.prototype.amount = "";

    /**
     * PrivateDealsV3Api tradeType.
     * @member {number} tradeType
     * @memberof PrivateDealsV3Api
     * @instance
     */
    PrivateDealsV3Api.prototype.tradeType = 0;

    /**
     * PrivateDealsV3Api isMaker.
     * @member {boolean} isMaker
     * @memberof PrivateDealsV3Api
     * @instance
     */
    PrivateDealsV3Api.prototype.isMaker = false;

    /**
     * PrivateDealsV3Api isSelfTrade.
     * @member {boolean} isSelfTrade
     * @memberof PrivateDealsV3Api
     * @instance
     */
    PrivateDealsV3Api.prototype.isSelfTrade = false;

    /**
     * PrivateDealsV3Api tradeId.
     * @member {string} tradeId
     * @memberof PrivateDealsV3Api
     * @instance
     */
    PrivateDealsV3Api.prototype.tradeId = "";

    /**
     * PrivateDealsV3Api clientOrderId.
     * @member {string} clientOrderId
     * @memberof PrivateDealsV3Api
     * @instance
     */
    PrivateDealsV3Api.prototype.clientOrderId = "";

    /**
     * PrivateDealsV3Api orderId.
     * @member {string} orderId
     * @memberof PrivateDealsV3Api
     * @instance
     */
    PrivateDealsV3Api.prototype.orderId = "";

    /**
     * PrivateDealsV3Api feeAmount.
     * @member {string} feeAmount
     * @memberof PrivateDealsV3Api
     * @instance
     */
    PrivateDealsV3Api.prototype.feeAmount = "";

    /**
     * PrivateDealsV3Api feeCurrency.
     * @member {string} feeCurrency
     * @memberof PrivateDealsV3Api
     * @instance
     */
    PrivateDealsV3Api.prototype.feeCurrency = "";

    /**
     * PrivateDealsV3Api time.
     * @member {number} time
     * @memberof PrivateDealsV3Api
     * @instance
     */
    PrivateDealsV3Api.prototype.time = $util.Long ? $util.Long.fromBits(0,0,false) : 0;

    /**
     * Creates a new PrivateDealsV3Api instance using the specified properties.
     * @function create
     * @memberof PrivateDealsV3Api
     * @static
     * @param {PrivateDealsV3Api.$Properties=} [properties] Properties to set
     * @returns {PrivateDealsV3Api} PrivateDealsV3Api instance
     * @type {{
     *   (properties: PrivateDealsV3Api.$Shape): PrivateDealsV3Api & PrivateDealsV3Api.$Shape;
     *   (properties?: PrivateDealsV3Api.$Properties): PrivateDealsV3Api;
     * }}
     */
    PrivateDealsV3Api.create = function(properties) {
        return new PrivateDealsV3Api(properties);
    };

    /**
     * Encodes the specified PrivateDealsV3Api message. Does not implicitly {@link PrivateDealsV3Api.verify|verify} messages.
     * @function encode
     * @memberof PrivateDealsV3Api
     * @static
     * @param {PrivateDealsV3Api.$Properties} message PrivateDealsV3Api message or plain object to encode
     * @param {$protobuf.Writer} [writer] Writer to encode to
     * @returns {$protobuf.Writer} Writer
     */
    PrivateDealsV3Api.encode = function (message, writer, _depth) {
        if (!writer)
            writer = $Writer.create();
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        if (message.price != null && $Object.hasOwnProperty.call(message, "price") && message.price !== "")
            writer.uint32(/* id 1, wireType 2 =*/10).string(message.price);
        if (message.quantity != null && $Object.hasOwnProperty.call(message, "quantity") && message.quantity !== "")
            writer.uint32(/* id 2, wireType 2 =*/18).string(message.quantity);
        if (message.amount != null && $Object.hasOwnProperty.call(message, "amount") && message.amount !== "")
            writer.uint32(/* id 3, wireType 2 =*/26).string(message.amount);
        if (message.tradeType != null && $Object.hasOwnProperty.call(message, "tradeType") && message.tradeType !== 0)
            writer.uint32(/* id 4, wireType 0 =*/32).int32(message.tradeType);
        if (message.isMaker != null && $Object.hasOwnProperty.call(message, "isMaker") && message.isMaker !== false)
            writer.uint32(/* id 5, wireType 0 =*/40).bool(message.isMaker);
        if (message.isSelfTrade != null && $Object.hasOwnProperty.call(message, "isSelfTrade") && message.isSelfTrade !== false)
            writer.uint32(/* id 6, wireType 0 =*/48).bool(message.isSelfTrade);
        if (message.tradeId != null && $Object.hasOwnProperty.call(message, "tradeId") && message.tradeId !== "")
            writer.uint32(/* id 7, wireType 2 =*/58).string(message.tradeId);
        if (message.clientOrderId != null && $Object.hasOwnProperty.call(message, "clientOrderId") && message.clientOrderId !== "")
            writer.uint32(/* id 8, wireType 2 =*/66).string(message.clientOrderId);
        if (message.orderId != null && $Object.hasOwnProperty.call(message, "orderId") && message.orderId !== "")
            writer.uint32(/* id 9, wireType 2 =*/74).string(message.orderId);
        if (message.feeAmount != null && $Object.hasOwnProperty.call(message, "feeAmount") && message.feeAmount !== "")
            writer.uint32(/* id 10, wireType 2 =*/82).string(message.feeAmount);
        if (message.feeCurrency != null && $Object.hasOwnProperty.call(message, "feeCurrency") && message.feeCurrency !== "")
            writer.uint32(/* id 11, wireType 2 =*/90).string(message.feeCurrency);
        if (message.time != null && $Object.hasOwnProperty.call(message, "time") && (typeof message.time === "object" ? message.time.low || message.time.high : message.time !== 0))
            writer.uint32(/* id 12, wireType 0 =*/96).int64(message.time);
        if (message.$unknowns != null && $Object.hasOwnProperty.call(message, "$unknowns"))
            for (let i = 0; i < message.$unknowns.length; ++i)
                writer.raw(message.$unknowns[i]);
        return writer;
    };

    /**
     * Decodes a PrivateDealsV3Api message from the specified reader or buffer.
     * @function decode
     * @memberof PrivateDealsV3Api
     * @static
     * @param {$protobuf.Reader|Uint8Array} reader Reader or buffer to decode from
     * @param {number} [length] Message length if known beforehand
     * @returns {PrivateDealsV3Api & PrivateDealsV3Api.$Shape} PrivateDealsV3Api
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    PrivateDealsV3Api.decode = function (reader, length, _end, _depth, _target) {
        if (!(reader instanceof $Reader))
            reader = $Reader.create(reader);
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $Reader.recursionLimit)
            throw $Error("max depth exceeded");
        let end, message, value;
        if (length === $undefined)
            end = reader.len;
        else {
            end = reader.pos + length;
            if (end > reader.len)
                throw $RangeError("index out of range");
            length = reader.len;
            reader.len = end;
        }
        message = _target || new $root.PrivateDealsV3Api();
        while (reader.pos < end) {
            let start = reader.pos;
            let tag = reader.tag();
            if (tag === _end) {
                _end = $undefined;
                break;
            }
            let wireType = tag & 7;
            switch (tag >>>= 3) {
            case 1: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.price = value;
                    else
                        delete message.price;
                    continue;
                }
            case 2: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.quantity = value;
                    else
                        delete message.quantity;
                    continue;
                }
            case 3: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.amount = value;
                    else
                        delete message.amount;
                    continue;
                }
            case 4: {
                    if (wireType !== 0)
                        break;
                    if (value = reader.int32())
                        message.tradeType = value;
                    else
                        delete message.tradeType;
                    continue;
                }
            case 5: {
                    if (wireType !== 0)
                        break;
                    if (value = reader.bool())
                        message.isMaker = value;
                    else
                        delete message.isMaker;
                    continue;
                }
            case 6: {
                    if (wireType !== 0)
                        break;
                    if (value = reader.bool())
                        message.isSelfTrade = value;
                    else
                        delete message.isSelfTrade;
                    continue;
                }
            case 7: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.tradeId = value;
                    else
                        delete message.tradeId;
                    continue;
                }
            case 8: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.clientOrderId = value;
                    else
                        delete message.clientOrderId;
                    continue;
                }
            case 9: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.orderId = value;
                    else
                        delete message.orderId;
                    continue;
                }
            case 10: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.feeAmount = value;
                    else
                        delete message.feeAmount;
                    continue;
                }
            case 11: {
                    if (wireType !== 2)
                        break;
                    if ((value = reader.stringVerify()).length)
                        message.feeCurrency = value;
                    else
                        delete message.feeCurrency;
                    continue;
                }
            case 12: {
                    if (wireType !== 0)
                        break;
                    if (typeof (value = reader.int64()) === "object" ? value.low || value.high : value !== 0)
                        message.time = value;
                    else
                        delete message.time;
                    continue;
                }
            }
            reader.skipType(wireType, _depth, tag);
            if (!reader.discardUnknown) {
                $util.makeProp(message, "$unknowns", false);
                (message.$unknowns || (message.$unknowns = [])).push(reader.raw(start, reader.pos));
            }
        }
        if (length !== $undefined) {
            if (reader.pos !== end)
                throw $RangeError("index out of range");
            reader.len = length;
        }
        if (_end !== $undefined)
            throw $Error("missing end group");
        return message;
    };

    /**
     * Verifies a PrivateDealsV3Api message.
     * @function verify
     * @memberof PrivateDealsV3Api
     * @static
     * @param {Object.<string,*>} message Plain object to verify
     * @returns {string|null} `null` if valid, otherwise the reason why it is not
     */
    PrivateDealsV3Api.verify = function (message, _depth) {
        if (typeof message !== "object" || message === null)
            return "object expected";
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            return "max depth exceeded";
        if (message.price != null && $Object.hasOwnProperty.call(message, "price"))
            if (!$util.isString(message.price))
                return "price: string expected";
        if (message.quantity != null && $Object.hasOwnProperty.call(message, "quantity"))
            if (!$util.isString(message.quantity))
                return "quantity: string expected";
        if (message.amount != null && $Object.hasOwnProperty.call(message, "amount"))
            if (!$util.isString(message.amount))
                return "amount: string expected";
        if (message.tradeType != null && $Object.hasOwnProperty.call(message, "tradeType"))
            if (!$util.isInteger(message.tradeType))
                return "tradeType: integer expected";
        if (message.isMaker != null && $Object.hasOwnProperty.call(message, "isMaker"))
            if (typeof message.isMaker !== "boolean")
                return "isMaker: boolean expected";
        if (message.isSelfTrade != null && $Object.hasOwnProperty.call(message, "isSelfTrade"))
            if (typeof message.isSelfTrade !== "boolean")
                return "isSelfTrade: boolean expected";
        if (message.tradeId != null && $Object.hasOwnProperty.call(message, "tradeId"))
            if (!$util.isString(message.tradeId))
                return "tradeId: string expected";
        if (message.clientOrderId != null && $Object.hasOwnProperty.call(message, "clientOrderId"))
            if (!$util.isString(message.clientOrderId))
                return "clientOrderId: string expected";
        if (message.orderId != null && $Object.hasOwnProperty.call(message, "orderId"))
            if (!$util.isString(message.orderId))
                return "orderId: string expected";
        if (message.feeAmount != null && $Object.hasOwnProperty.call(message, "feeAmount"))
            if (!$util.isString(message.feeAmount))
                return "feeAmount: string expected";
        if (message.feeCurrency != null && $Object.hasOwnProperty.call(message, "feeCurrency"))
            if (!$util.isString(message.feeCurrency))
                return "feeCurrency: string expected";
        if (message.time != null && $Object.hasOwnProperty.call(message, "time"))
            if (!$util.isInteger(message.time) && !(message.time && $util.isInteger(message.time.low) && $util.isInteger(message.time.high)))
                return "time: integer|Long expected";
        return null;
    };

    /**
     * Creates a PrivateDealsV3Api message from a plain object. Also converts values to their respective internal types.
     * @function fromObject
     * @memberof PrivateDealsV3Api
     * @static
     * @param {Object.<string,*>} object Plain object
     * @returns {PrivateDealsV3Api} PrivateDealsV3Api
     */
    PrivateDealsV3Api.fromObject = function (object, _depth) {
        if (object instanceof $root.PrivateDealsV3Api)
            return object;
        if (!$util.isObject(object))
            throw $TypeError(".PrivateDealsV3Api: object expected");
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let message = new $root.PrivateDealsV3Api();
        if (object.price != null)
            if (typeof object.price !== "string" || object.price.length)
                message.price = $String(object.price);
        if (object.quantity != null)
            if (typeof object.quantity !== "string" || object.quantity.length)
                message.quantity = $String(object.quantity);
        if (object.amount != null)
            if (typeof object.amount !== "string" || object.amount.length)
                message.amount = $String(object.amount);
        if (object.tradeType != null)
            if ($Number(object.tradeType) !== 0)
                message.tradeType = object.tradeType | 0;
        if (object.isMaker != null)
            if (object.isMaker)
                message.isMaker = $Boolean(object.isMaker);
        if (object.isSelfTrade != null)
            if (object.isSelfTrade)
                message.isSelfTrade = $Boolean(object.isSelfTrade);
        if (object.tradeId != null)
            if (typeof object.tradeId !== "string" || object.tradeId.length)
                message.tradeId = $String(object.tradeId);
        if (object.clientOrderId != null)
            if (typeof object.clientOrderId !== "string" || object.clientOrderId.length)
                message.clientOrderId = $String(object.clientOrderId);
        if (object.orderId != null)
            if (typeof object.orderId !== "string" || object.orderId.length)
                message.orderId = $String(object.orderId);
        if (object.feeAmount != null)
            if (typeof object.feeAmount !== "string" || object.feeAmount.length)
                message.feeAmount = $String(object.feeAmount);
        if (object.feeCurrency != null)
            if (typeof object.feeCurrency !== "string" || object.feeCurrency.length)
                message.feeCurrency = $String(object.feeCurrency);
        if (object.time != null)
            if (typeof object.time === "object" ? object.time.low || object.time.high : $Number(object.time) !== 0)
                if ($util.Long)
                    message.time = $util.Long.fromValue(object.time, false);
                else if (typeof object.time === "string")
                    message.time = $parseInt(object.time, 10);
                else if (typeof object.time === "number")
                    message.time = object.time;
                else if (typeof object.time === "object")
                    message.time = new $util.LongBits(object.time.low >>> 0, object.time.high >>> 0).toNumber();
        return message;
    };

    /**
     * Creates a plain object from a PrivateDealsV3Api message. Also converts values to other types if specified.
     * @function toObject
     * @memberof PrivateDealsV3Api
     * @static
     * @param {PrivateDealsV3Api} message PrivateDealsV3Api
     * @param {$protobuf.IConversionOptions} [options] Conversion options
     * @returns {Object.<string,*>} Plain object
     */
    PrivateDealsV3Api.toObject = function (message, options, _depth) {
        if (!options)
            options = {};
        if (_depth === $undefined)
            _depth = 0;
        if (_depth > $util.recursionLimit)
            throw $Error("max depth exceeded");
        let object = {};
        if (options.defaults) {
            object.price = "";
            object.quantity = "";
            object.amount = "";
            object.tradeType = 0;
            object.isMaker = false;
            object.isSelfTrade = false;
            object.tradeId = "";
            object.clientOrderId = "";
            object.orderId = "";
            object.feeAmount = "";
            object.feeCurrency = "";
            if ($util.Long) {
                let long = new $util.Long(0, 0, false);
                object.time = options.longs === $String ? long.toString() : options.longs === $Number ? long.toNumber() : typeof $BigInt !== "undefined" && options.longs === $BigInt ? long.toBigInt() : long;
            } else
                object.time = options.longs === $String ? "0" : typeof $BigInt !== "undefined" && options.longs === $BigInt ? $BigInt("0") : 0;
        }
        if (message.price != null && $Object.hasOwnProperty.call(message, "price"))
            object.price = message.price;
        if (message.quantity != null && $Object.hasOwnProperty.call(message, "quantity"))
            object.quantity = message.quantity;
        if (message.amount != null && $Object.hasOwnProperty.call(message, "amount"))
            object.amount = message.amount;
        if (message.tradeType != null && $Object.hasOwnProperty.call(message, "tradeType"))
            object.tradeType = message.tradeType;
        if (message.isMaker != null && $Object.hasOwnProperty.call(message, "isMaker"))
            object.isMaker = message.isMaker;
        if (message.isSelfTrade != null && $Object.hasOwnProperty.call(message, "isSelfTrade"))
            object.isSelfTrade = message.isSelfTrade;
        if (message.tradeId != null && $Object.hasOwnProperty.call(message, "tradeId"))
            object.tradeId = message.tradeId;
        if (message.clientOrderId != null && $Object.hasOwnProperty.call(message, "clientOrderId"))
            object.clientOrderId = message.clientOrderId;
        if (message.orderId != null && $Object.hasOwnProperty.call(message, "orderId"))
            object.orderId = message.orderId;
        if (message.feeAmount != null && $Object.hasOwnProperty.call(message, "feeAmount"))
            object.feeAmount = message.feeAmount;
        if (message.feeCurrency != null && $Object.hasOwnProperty.call(message, "feeCurrency"))
            object.feeCurrency = message.feeCurrency;
        if (message.time != null && $Object.hasOwnProperty.call(message, "time"))
            if (typeof $BigInt !== "undefined" && options.longs === $BigInt)
                object.time = typeof message.time === "number" ? $BigInt(message.time) : $util.Long.fromBits(message.time.low >>> 0, message.time.high >>> 0, false).toBigInt();
            else if (typeof message.time === "number")
                object.time = options.longs === $String ? $String(message.time) : message.time;
            else
                object.time = options.longs === $String ? $util.Long.prototype.toString.call(message.time) : options.longs === $Number ? new $util.LongBits(message.time.low >>> 0, message.time.high >>> 0).toNumber() : message.time;
        return object;
    };

    /**
     * Converts this PrivateDealsV3Api to JSON.
     * @function toJSON
     * @memberof PrivateDealsV3Api
     * @instance
     * @returns {Object.<string,*>} JSON object
     */
    PrivateDealsV3Api.prototype.toJSON = function() {
        return PrivateDealsV3Api.toObject(this, $protobuf.util.toJSONOptions);
    };

    return PrivateDealsV3Api;
})();

export {
  $root as default
};
