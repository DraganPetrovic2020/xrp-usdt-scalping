import * as $protobuf from "protobufjs";
import Long = require("long");

/**
 * Properties of a PushDataV3ApiWrapper.
 * @deprecated Use PushDataV3ApiWrapper.$Properties instead.
 */
export interface IPushDataV3ApiWrapper extends PushDataV3ApiWrapper.$Properties {
}

/** Represents a PushDataV3ApiWrapper. */
export class PushDataV3ApiWrapper {

    /**
     * Constructs a new PushDataV3ApiWrapper.
     * @param [properties] Properties to set
     */
    constructor(properties?: PushDataV3ApiWrapper.$Properties);

    /** Unknown fields preserved while decoding when enabled */
    $unknowns?: Uint8Array[];

    /** PushDataV3ApiWrapper channel. */
    channel: string;

    /** PushDataV3ApiWrapper privateDeals. */
    privateDeals?: (PrivateDealsV3Api.$Properties|null);

    /** PushDataV3ApiWrapper publicAggreDepths. */
    publicAggreDepths?: (PublicAggreDepthsV3Api.$Properties|null);

    /** PushDataV3ApiWrapper publicAggreDeals. */
    publicAggreDeals?: (PublicAggreDealsV3Api.$Properties|null);

    /** PushDataV3ApiWrapper publicAggreBookTicker. */
    publicAggreBookTicker?: (PublicAggreBookTickerV3Api.$Properties|null);

    /** PushDataV3ApiWrapper symbol. */
    symbol?: (string|null);

    /** PushDataV3ApiWrapper symbolId. */
    symbolId?: (string|null);

    /** PushDataV3ApiWrapper createTime. */
    createTime?: (number|null);

    /** PushDataV3ApiWrapper sendTime. */
    sendTime?: (number|null);

    /** PushDataV3ApiWrapper body. */
    body?: ("privateDeals"|"publicAggreDepths"|"publicAggreDeals"|"publicAggreBookTicker");

    /**
     * Creates a new PushDataV3ApiWrapper instance using the specified properties.
     * @param [properties] Properties to set
     * @returns PushDataV3ApiWrapper instance
     */
    static create(properties: PushDataV3ApiWrapper.$Shape): PushDataV3ApiWrapper & PushDataV3ApiWrapper.$Shape;
    static create(properties?: PushDataV3ApiWrapper.$Properties): PushDataV3ApiWrapper;

    /**
     * Encodes the specified PushDataV3ApiWrapper message. Does not implicitly {@link PushDataV3ApiWrapper.verify|verify} messages.
     * @param message PushDataV3ApiWrapper message or plain object to encode
     * @param [writer] Writer to encode to
     * @returns Writer
     */
    static encode(message: PushDataV3ApiWrapper.$Properties, writer?: $protobuf.Writer): $protobuf.Writer;

    /**
     * Decodes a PushDataV3ApiWrapper message from the specified reader or buffer.
     * @param reader Reader or buffer to decode from
     * @param [length] Message length if known beforehand
     * @returns {PushDataV3ApiWrapper & PushDataV3ApiWrapper.$Shape} PushDataV3ApiWrapper
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    static decode(reader: ($protobuf.Reader|Uint8Array), length?: number): PushDataV3ApiWrapper & PushDataV3ApiWrapper.$Shape;

    /**
     * Verifies a PushDataV3ApiWrapper message.
     * @param message Plain object to verify
     * @returns `null` if valid, otherwise the reason why it is not
     */
    static verify(message: { [k: string]: any }): (string|null);

    /**
     * Creates a PushDataV3ApiWrapper message from a plain object. Also converts values to their respective internal types.
     * @param object Plain object
     * @returns PushDataV3ApiWrapper
     */
    static fromObject(object: { [k: string]: any }): PushDataV3ApiWrapper;

    /**
     * Creates a plain object from a PushDataV3ApiWrapper message. Also converts values to other types if specified.
     * @param message PushDataV3ApiWrapper
     * @param [options] Conversion options
     * @returns Plain object
     */
    static toObject(message: PushDataV3ApiWrapper, options?: $protobuf.IConversionOptions): { [k: string]: any };

    /**
     * Converts this PushDataV3ApiWrapper to JSON.
     * @returns JSON object
     */
    toJSON(): { [k: string]: any };
}

export namespace PushDataV3ApiWrapper {

    /** Properties of a PushDataV3ApiWrapper. */
    interface $Properties {

        /** PushDataV3ApiWrapper channel */
        channel?: (string|null);

        /** PushDataV3ApiWrapper privateDeals */
        privateDeals?: (PrivateDealsV3Api.$Properties|null);

        /** PushDataV3ApiWrapper publicAggreDepths */
        publicAggreDepths?: (PublicAggreDepthsV3Api.$Properties|null);

        /** PushDataV3ApiWrapper publicAggreDeals */
        publicAggreDeals?: (PublicAggreDealsV3Api.$Properties|null);

        /** PushDataV3ApiWrapper publicAggreBookTicker */
        publicAggreBookTicker?: (PublicAggreBookTickerV3Api.$Properties|null);

        /** PushDataV3ApiWrapper symbol */
        symbol?: (string|null);

        /** PushDataV3ApiWrapper symbolId */
        symbolId?: (string|null);

        /** PushDataV3ApiWrapper createTime */
        createTime?: (number|null);

        /** PushDataV3ApiWrapper sendTime */
        sendTime?: (number|null);

        /** PushDataV3ApiWrapper body */
        body?: ("privateDeals"|"publicAggreDepths"|"publicAggreDeals"|"publicAggreBookTicker");

        /** Unknown fields preserved while decoding when enabled */
        $unknowns?: Uint8Array[];
    }

    /** Narrowed shape of a PushDataV3ApiWrapper. */
    type $Shape = {
      channel?: string|null;
      privateDeals?: PrivateDealsV3Api.$Shape|null;
      publicAggreDepths?: PublicAggreDepthsV3Api.$Shape|null;
      publicAggreDeals?: PublicAggreDealsV3Api.$Shape|null;
      publicAggreBookTicker?: PublicAggreBookTickerV3Api.$Shape|null;
      symbol?: string|null;
      symbolId?: string|null;
      createTime?: number|null;
      sendTime?: number|null;
      $unknowns?: Uint8Array[];
    } & (
      ({ body?: undefined; privateDeals?: null; publicAggreDepths?: null; publicAggreDeals?: null; publicAggreBookTicker?: null }|{ body?: "privateDeals"; privateDeals: PrivateDealsV3Api.$Shape; publicAggreDepths?: null; publicAggreDeals?: null; publicAggreBookTicker?: null }|{ body?: "publicAggreDepths"; privateDeals?: null; publicAggreDepths: PublicAggreDepthsV3Api.$Shape; publicAggreDeals?: null; publicAggreBookTicker?: null }|{ body?: "publicAggreDeals"; privateDeals?: null; publicAggreDepths?: null; publicAggreDeals: PublicAggreDealsV3Api.$Shape; publicAggreBookTicker?: null }|{ body?: "publicAggreBookTicker"; privateDeals?: null; publicAggreDepths?: null; publicAggreDeals?: null; publicAggreBookTicker: PublicAggreBookTickerV3Api.$Shape })
    );
}

/**
 * Properties of a PublicAggreDepthsV3Api.
 * @deprecated Use PublicAggreDepthsV3Api.$Properties instead.
 */
export interface IPublicAggreDepthsV3Api extends PublicAggreDepthsV3Api.$Properties {
}

/** Represents a PublicAggreDepthsV3Api. */
export class PublicAggreDepthsV3Api {

    /**
     * Constructs a new PublicAggreDepthsV3Api.
     * @param [properties] Properties to set
     */
    constructor(properties?: PublicAggreDepthsV3Api.$Properties);

    /** Unknown fields preserved while decoding when enabled */
    $unknowns?: Uint8Array[];

    /** PublicAggreDepthsV3Api asks. */
    asks: PublicAggreDepthV3ApiItem.$Properties[];

    /** PublicAggreDepthsV3Api bids. */
    bids: PublicAggreDepthV3ApiItem.$Properties[];

    /** PublicAggreDepthsV3Api eventType. */
    eventType: string;

    /** PublicAggreDepthsV3Api fromVersion. */
    fromVersion: string;

    /** PublicAggreDepthsV3Api toVersion. */
    toVersion: string;

    /** PublicAggreDepthsV3Api lastOrderCreateTime. */
    lastOrderCreateTime: number;

    /**
     * Creates a new PublicAggreDepthsV3Api instance using the specified properties.
     * @param [properties] Properties to set
     * @returns PublicAggreDepthsV3Api instance
     */
    static create(properties: PublicAggreDepthsV3Api.$Shape): PublicAggreDepthsV3Api & PublicAggreDepthsV3Api.$Shape;
    static create(properties?: PublicAggreDepthsV3Api.$Properties): PublicAggreDepthsV3Api;

    /**
     * Encodes the specified PublicAggreDepthsV3Api message. Does not implicitly {@link PublicAggreDepthsV3Api.verify|verify} messages.
     * @param message PublicAggreDepthsV3Api message or plain object to encode
     * @param [writer] Writer to encode to
     * @returns Writer
     */
    static encode(message: PublicAggreDepthsV3Api.$Properties, writer?: $protobuf.Writer): $protobuf.Writer;

    /**
     * Decodes a PublicAggreDepthsV3Api message from the specified reader or buffer.
     * @param reader Reader or buffer to decode from
     * @param [length] Message length if known beforehand
     * @returns {PublicAggreDepthsV3Api & PublicAggreDepthsV3Api.$Shape} PublicAggreDepthsV3Api
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    static decode(reader: ($protobuf.Reader|Uint8Array), length?: number): PublicAggreDepthsV3Api & PublicAggreDepthsV3Api.$Shape;

    /**
     * Verifies a PublicAggreDepthsV3Api message.
     * @param message Plain object to verify
     * @returns `null` if valid, otherwise the reason why it is not
     */
    static verify(message: { [k: string]: any }): (string|null);

    /**
     * Creates a PublicAggreDepthsV3Api message from a plain object. Also converts values to their respective internal types.
     * @param object Plain object
     * @returns PublicAggreDepthsV3Api
     */
    static fromObject(object: { [k: string]: any }): PublicAggreDepthsV3Api;

    /**
     * Creates a plain object from a PublicAggreDepthsV3Api message. Also converts values to other types if specified.
     * @param message PublicAggreDepthsV3Api
     * @param [options] Conversion options
     * @returns Plain object
     */
    static toObject(message: PublicAggreDepthsV3Api, options?: $protobuf.IConversionOptions): { [k: string]: any };

    /**
     * Converts this PublicAggreDepthsV3Api to JSON.
     * @returns JSON object
     */
    toJSON(): { [k: string]: any };
}

export namespace PublicAggreDepthsV3Api {

    /** Properties of a PublicAggreDepthsV3Api. */
    interface $Properties {

        /** PublicAggreDepthsV3Api asks */
        asks?: (PublicAggreDepthV3ApiItem.$Properties[]|null);

        /** PublicAggreDepthsV3Api bids */
        bids?: (PublicAggreDepthV3ApiItem.$Properties[]|null);

        /** PublicAggreDepthsV3Api eventType */
        eventType?: (string|null);

        /** PublicAggreDepthsV3Api fromVersion */
        fromVersion?: (string|null);

        /** PublicAggreDepthsV3Api toVersion */
        toVersion?: (string|null);

        /** PublicAggreDepthsV3Api lastOrderCreateTime */
        lastOrderCreateTime?: (number|null);

        /** Unknown fields preserved while decoding when enabled */
        $unknowns?: Uint8Array[];
    }

    /** Shape of a PublicAggreDepthsV3Api. */
    type $Shape = PublicAggreDepthsV3Api.$Properties;
}

/**
 * Properties of a PublicAggreDepthV3ApiItem.
 * @deprecated Use PublicAggreDepthV3ApiItem.$Properties instead.
 */
export interface IPublicAggreDepthV3ApiItem extends PublicAggreDepthV3ApiItem.$Properties {
}

/** Represents a PublicAggreDepthV3ApiItem. */
export class PublicAggreDepthV3ApiItem {

    /**
     * Constructs a new PublicAggreDepthV3ApiItem.
     * @param [properties] Properties to set
     */
    constructor(properties?: PublicAggreDepthV3ApiItem.$Properties);

    /** Unknown fields preserved while decoding when enabled */
    $unknowns?: Uint8Array[];

    /** PublicAggreDepthV3ApiItem price. */
    price: string;

    /** PublicAggreDepthV3ApiItem quantity. */
    quantity: string;

    /**
     * Creates a new PublicAggreDepthV3ApiItem instance using the specified properties.
     * @param [properties] Properties to set
     * @returns PublicAggreDepthV3ApiItem instance
     */
    static create(properties: PublicAggreDepthV3ApiItem.$Shape): PublicAggreDepthV3ApiItem & PublicAggreDepthV3ApiItem.$Shape;
    static create(properties?: PublicAggreDepthV3ApiItem.$Properties): PublicAggreDepthV3ApiItem;

    /**
     * Encodes the specified PublicAggreDepthV3ApiItem message. Does not implicitly {@link PublicAggreDepthV3ApiItem.verify|verify} messages.
     * @param message PublicAggreDepthV3ApiItem message or plain object to encode
     * @param [writer] Writer to encode to
     * @returns Writer
     */
    static encode(message: PublicAggreDepthV3ApiItem.$Properties, writer?: $protobuf.Writer): $protobuf.Writer;

    /**
     * Decodes a PublicAggreDepthV3ApiItem message from the specified reader or buffer.
     * @param reader Reader or buffer to decode from
     * @param [length] Message length if known beforehand
     * @returns {PublicAggreDepthV3ApiItem & PublicAggreDepthV3ApiItem.$Shape} PublicAggreDepthV3ApiItem
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    static decode(reader: ($protobuf.Reader|Uint8Array), length?: number): PublicAggreDepthV3ApiItem & PublicAggreDepthV3ApiItem.$Shape;

    /**
     * Verifies a PublicAggreDepthV3ApiItem message.
     * @param message Plain object to verify
     * @returns `null` if valid, otherwise the reason why it is not
     */
    static verify(message: { [k: string]: any }): (string|null);

    /**
     * Creates a PublicAggreDepthV3ApiItem message from a plain object. Also converts values to their respective internal types.
     * @param object Plain object
     * @returns PublicAggreDepthV3ApiItem
     */
    static fromObject(object: { [k: string]: any }): PublicAggreDepthV3ApiItem;

    /**
     * Creates a plain object from a PublicAggreDepthV3ApiItem message. Also converts values to other types if specified.
     * @param message PublicAggreDepthV3ApiItem
     * @param [options] Conversion options
     * @returns Plain object
     */
    static toObject(message: PublicAggreDepthV3ApiItem, options?: $protobuf.IConversionOptions): { [k: string]: any };

    /**
     * Converts this PublicAggreDepthV3ApiItem to JSON.
     * @returns JSON object
     */
    toJSON(): { [k: string]: any };
}

export namespace PublicAggreDepthV3ApiItem {

    /** Properties of a PublicAggreDepthV3ApiItem. */
    interface $Properties {

        /** PublicAggreDepthV3ApiItem price */
        price?: (string|null);

        /** PublicAggreDepthV3ApiItem quantity */
        quantity?: (string|null);

        /** Unknown fields preserved while decoding when enabled */
        $unknowns?: Uint8Array[];
    }

    /** Shape of a PublicAggreDepthV3ApiItem. */
    type $Shape = PublicAggreDepthV3ApiItem.$Properties;
}

/**
 * Properties of a PublicAggreDealsV3Api.
 * @deprecated Use PublicAggreDealsV3Api.$Properties instead.
 */
export interface IPublicAggreDealsV3Api extends PublicAggreDealsV3Api.$Properties {
}

/** Represents a PublicAggreDealsV3Api. */
export class PublicAggreDealsV3Api {

    /**
     * Constructs a new PublicAggreDealsV3Api.
     * @param [properties] Properties to set
     */
    constructor(properties?: PublicAggreDealsV3Api.$Properties);

    /** Unknown fields preserved while decoding when enabled */
    $unknowns?: Uint8Array[];

    /** PublicAggreDealsV3Api deals. */
    deals: PublicAggreDealsV3ApiItem.$Properties[];

    /** PublicAggreDealsV3Api eventType. */
    eventType: string;

    /**
     * Creates a new PublicAggreDealsV3Api instance using the specified properties.
     * @param [properties] Properties to set
     * @returns PublicAggreDealsV3Api instance
     */
    static create(properties: PublicAggreDealsV3Api.$Shape): PublicAggreDealsV3Api & PublicAggreDealsV3Api.$Shape;
    static create(properties?: PublicAggreDealsV3Api.$Properties): PublicAggreDealsV3Api;

    /**
     * Encodes the specified PublicAggreDealsV3Api message. Does not implicitly {@link PublicAggreDealsV3Api.verify|verify} messages.
     * @param message PublicAggreDealsV3Api message or plain object to encode
     * @param [writer] Writer to encode to
     * @returns Writer
     */
    static encode(message: PublicAggreDealsV3Api.$Properties, writer?: $protobuf.Writer): $protobuf.Writer;

    /**
     * Decodes a PublicAggreDealsV3Api message from the specified reader or buffer.
     * @param reader Reader or buffer to decode from
     * @param [length] Message length if known beforehand
     * @returns {PublicAggreDealsV3Api & PublicAggreDealsV3Api.$Shape} PublicAggreDealsV3Api
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    static decode(reader: ($protobuf.Reader|Uint8Array), length?: number): PublicAggreDealsV3Api & PublicAggreDealsV3Api.$Shape;

    /**
     * Verifies a PublicAggreDealsV3Api message.
     * @param message Plain object to verify
     * @returns `null` if valid, otherwise the reason why it is not
     */
    static verify(message: { [k: string]: any }): (string|null);

    /**
     * Creates a PublicAggreDealsV3Api message from a plain object. Also converts values to their respective internal types.
     * @param object Plain object
     * @returns PublicAggreDealsV3Api
     */
    static fromObject(object: { [k: string]: any }): PublicAggreDealsV3Api;

    /**
     * Creates a plain object from a PublicAggreDealsV3Api message. Also converts values to other types if specified.
     * @param message PublicAggreDealsV3Api
     * @param [options] Conversion options
     * @returns Plain object
     */
    static toObject(message: PublicAggreDealsV3Api, options?: $protobuf.IConversionOptions): { [k: string]: any };

    /**
     * Converts this PublicAggreDealsV3Api to JSON.
     * @returns JSON object
     */
    toJSON(): { [k: string]: any };
}

export namespace PublicAggreDealsV3Api {

    /** Properties of a PublicAggreDealsV3Api. */
    interface $Properties {

        /** PublicAggreDealsV3Api deals */
        deals?: (PublicAggreDealsV3ApiItem.$Properties[]|null);

        /** PublicAggreDealsV3Api eventType */
        eventType?: (string|null);

        /** Unknown fields preserved while decoding when enabled */
        $unknowns?: Uint8Array[];
    }

    /** Shape of a PublicAggreDealsV3Api. */
    type $Shape = PublicAggreDealsV3Api.$Properties;
}

/**
 * Properties of a PublicAggreDealsV3ApiItem.
 * @deprecated Use PublicAggreDealsV3ApiItem.$Properties instead.
 */
export interface IPublicAggreDealsV3ApiItem extends PublicAggreDealsV3ApiItem.$Properties {
}

/** Represents a PublicAggreDealsV3ApiItem. */
export class PublicAggreDealsV3ApiItem {

    /**
     * Constructs a new PublicAggreDealsV3ApiItem.
     * @param [properties] Properties to set
     */
    constructor(properties?: PublicAggreDealsV3ApiItem.$Properties);

    /** Unknown fields preserved while decoding when enabled */
    $unknowns?: Uint8Array[];

    /** PublicAggreDealsV3ApiItem price. */
    price: string;

    /** PublicAggreDealsV3ApiItem quantity. */
    quantity: string;

    /** PublicAggreDealsV3ApiItem tradeType. */
    tradeType: number;

    /** PublicAggreDealsV3ApiItem time. */
    time: number;

    /** PublicAggreDealsV3ApiItem tradeId. */
    tradeId: string;

    /**
     * Creates a new PublicAggreDealsV3ApiItem instance using the specified properties.
     * @param [properties] Properties to set
     * @returns PublicAggreDealsV3ApiItem instance
     */
    static create(properties: PublicAggreDealsV3ApiItem.$Shape): PublicAggreDealsV3ApiItem & PublicAggreDealsV3ApiItem.$Shape;
    static create(properties?: PublicAggreDealsV3ApiItem.$Properties): PublicAggreDealsV3ApiItem;

    /**
     * Encodes the specified PublicAggreDealsV3ApiItem message. Does not implicitly {@link PublicAggreDealsV3ApiItem.verify|verify} messages.
     * @param message PublicAggreDealsV3ApiItem message or plain object to encode
     * @param [writer] Writer to encode to
     * @returns Writer
     */
    static encode(message: PublicAggreDealsV3ApiItem.$Properties, writer?: $protobuf.Writer): $protobuf.Writer;

    /**
     * Decodes a PublicAggreDealsV3ApiItem message from the specified reader or buffer.
     * @param reader Reader or buffer to decode from
     * @param [length] Message length if known beforehand
     * @returns {PublicAggreDealsV3ApiItem & PublicAggreDealsV3ApiItem.$Shape} PublicAggreDealsV3ApiItem
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    static decode(reader: ($protobuf.Reader|Uint8Array), length?: number): PublicAggreDealsV3ApiItem & PublicAggreDealsV3ApiItem.$Shape;

    /**
     * Verifies a PublicAggreDealsV3ApiItem message.
     * @param message Plain object to verify
     * @returns `null` if valid, otherwise the reason why it is not
     */
    static verify(message: { [k: string]: any }): (string|null);

    /**
     * Creates a PublicAggreDealsV3ApiItem message from a plain object. Also converts values to their respective internal types.
     * @param object Plain object
     * @returns PublicAggreDealsV3ApiItem
     */
    static fromObject(object: { [k: string]: any }): PublicAggreDealsV3ApiItem;

    /**
     * Creates a plain object from a PublicAggreDealsV3ApiItem message. Also converts values to other types if specified.
     * @param message PublicAggreDealsV3ApiItem
     * @param [options] Conversion options
     * @returns Plain object
     */
    static toObject(message: PublicAggreDealsV3ApiItem, options?: $protobuf.IConversionOptions): { [k: string]: any };

    /**
     * Converts this PublicAggreDealsV3ApiItem to JSON.
     * @returns JSON object
     */
    toJSON(): { [k: string]: any };
}

export namespace PublicAggreDealsV3ApiItem {

    /** Properties of a PublicAggreDealsV3ApiItem. */
    interface $Properties {

        /** PublicAggreDealsV3ApiItem price */
        price?: (string|null);

        /** PublicAggreDealsV3ApiItem quantity */
        quantity?: (string|null);

        /** PublicAggreDealsV3ApiItem tradeType */
        tradeType?: (number|null);

        /** PublicAggreDealsV3ApiItem time */
        time?: (number|null);

        /** PublicAggreDealsV3ApiItem tradeId */
        tradeId?: (string|null);

        /** Unknown fields preserved while decoding when enabled */
        $unknowns?: Uint8Array[];
    }

    /** Shape of a PublicAggreDealsV3ApiItem. */
    type $Shape = PublicAggreDealsV3ApiItem.$Properties;
}

/**
 * Properties of a PublicAggreBookTickerV3Api.
 * @deprecated Use PublicAggreBookTickerV3Api.$Properties instead.
 */
export interface IPublicAggreBookTickerV3Api extends PublicAggreBookTickerV3Api.$Properties {
}

/** Represents a PublicAggreBookTickerV3Api. */
export class PublicAggreBookTickerV3Api {

    /**
     * Constructs a new PublicAggreBookTickerV3Api.
     * @param [properties] Properties to set
     */
    constructor(properties?: PublicAggreBookTickerV3Api.$Properties);

    /** Unknown fields preserved while decoding when enabled */
    $unknowns?: Uint8Array[];

    /** PublicAggreBookTickerV3Api bidPrice. */
    bidPrice: string;

    /** PublicAggreBookTickerV3Api bidQuantity. */
    bidQuantity: string;

    /** PublicAggreBookTickerV3Api askPrice. */
    askPrice: string;

    /** PublicAggreBookTickerV3Api askQuantity. */
    askQuantity: string;

    /** PublicAggreBookTickerV3Api version. */
    version: string;

    /** PublicAggreBookTickerV3Api lastOrderCreateTime. */
    lastOrderCreateTime: number;

    /**
     * Creates a new PublicAggreBookTickerV3Api instance using the specified properties.
     * @param [properties] Properties to set
     * @returns PublicAggreBookTickerV3Api instance
     */
    static create(properties: PublicAggreBookTickerV3Api.$Shape): PublicAggreBookTickerV3Api & PublicAggreBookTickerV3Api.$Shape;
    static create(properties?: PublicAggreBookTickerV3Api.$Properties): PublicAggreBookTickerV3Api;

    /**
     * Encodes the specified PublicAggreBookTickerV3Api message. Does not implicitly {@link PublicAggreBookTickerV3Api.verify|verify} messages.
     * @param message PublicAggreBookTickerV3Api message or plain object to encode
     * @param [writer] Writer to encode to
     * @returns Writer
     */
    static encode(message: PublicAggreBookTickerV3Api.$Properties, writer?: $protobuf.Writer): $protobuf.Writer;

    /**
     * Decodes a PublicAggreBookTickerV3Api message from the specified reader or buffer.
     * @param reader Reader or buffer to decode from
     * @param [length] Message length if known beforehand
     * @returns {PublicAggreBookTickerV3Api & PublicAggreBookTickerV3Api.$Shape} PublicAggreBookTickerV3Api
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    static decode(reader: ($protobuf.Reader|Uint8Array), length?: number): PublicAggreBookTickerV3Api & PublicAggreBookTickerV3Api.$Shape;

    /**
     * Verifies a PublicAggreBookTickerV3Api message.
     * @param message Plain object to verify
     * @returns `null` if valid, otherwise the reason why it is not
     */
    static verify(message: { [k: string]: any }): (string|null);

    /**
     * Creates a PublicAggreBookTickerV3Api message from a plain object. Also converts values to their respective internal types.
     * @param object Plain object
     * @returns PublicAggreBookTickerV3Api
     */
    static fromObject(object: { [k: string]: any }): PublicAggreBookTickerV3Api;

    /**
     * Creates a plain object from a PublicAggreBookTickerV3Api message. Also converts values to other types if specified.
     * @param message PublicAggreBookTickerV3Api
     * @param [options] Conversion options
     * @returns Plain object
     */
    static toObject(message: PublicAggreBookTickerV3Api, options?: $protobuf.IConversionOptions): { [k: string]: any };

    /**
     * Converts this PublicAggreBookTickerV3Api to JSON.
     * @returns JSON object
     */
    toJSON(): { [k: string]: any };
}

export namespace PublicAggreBookTickerV3Api {

    /** Properties of a PublicAggreBookTickerV3Api. */
    interface $Properties {

        /** PublicAggreBookTickerV3Api bidPrice */
        bidPrice?: (string|null);

        /** PublicAggreBookTickerV3Api bidQuantity */
        bidQuantity?: (string|null);

        /** PublicAggreBookTickerV3Api askPrice */
        askPrice?: (string|null);

        /** PublicAggreBookTickerV3Api askQuantity */
        askQuantity?: (string|null);

        /** PublicAggreBookTickerV3Api version */
        version?: (string|null);

        /** PublicAggreBookTickerV3Api lastOrderCreateTime */
        lastOrderCreateTime?: (number|null);

        /** Unknown fields preserved while decoding when enabled */
        $unknowns?: Uint8Array[];
    }

    /** Shape of a PublicAggreBookTickerV3Api. */
    type $Shape = PublicAggreBookTickerV3Api.$Properties;
}

/**
 * Properties of a PrivateDealsV3Api.
 * @deprecated Use PrivateDealsV3Api.$Properties instead.
 */
export interface IPrivateDealsV3Api extends PrivateDealsV3Api.$Properties {
}

/** Represents a PrivateDealsV3Api. */
export class PrivateDealsV3Api {

    /**
     * Constructs a new PrivateDealsV3Api.
     * @param [properties] Properties to set
     */
    constructor(properties?: PrivateDealsV3Api.$Properties);

    /** Unknown fields preserved while decoding when enabled */
    $unknowns?: Uint8Array[];

    /** PrivateDealsV3Api price. */
    price: string;

    /** PrivateDealsV3Api quantity. */
    quantity: string;

    /** PrivateDealsV3Api amount. */
    amount: string;

    /** PrivateDealsV3Api tradeType. */
    tradeType: number;

    /** PrivateDealsV3Api isMaker. */
    isMaker: boolean;

    /** PrivateDealsV3Api isSelfTrade. */
    isSelfTrade: boolean;

    /** PrivateDealsV3Api tradeId. */
    tradeId: string;

    /** PrivateDealsV3Api clientOrderId. */
    clientOrderId: string;

    /** PrivateDealsV3Api orderId. */
    orderId: string;

    /** PrivateDealsV3Api feeAmount. */
    feeAmount: string;

    /** PrivateDealsV3Api feeCurrency. */
    feeCurrency: string;

    /** PrivateDealsV3Api time. */
    time: number;

    /**
     * Creates a new PrivateDealsV3Api instance using the specified properties.
     * @param [properties] Properties to set
     * @returns PrivateDealsV3Api instance
     */
    static create(properties: PrivateDealsV3Api.$Shape): PrivateDealsV3Api & PrivateDealsV3Api.$Shape;
    static create(properties?: PrivateDealsV3Api.$Properties): PrivateDealsV3Api;

    /**
     * Encodes the specified PrivateDealsV3Api message. Does not implicitly {@link PrivateDealsV3Api.verify|verify} messages.
     * @param message PrivateDealsV3Api message or plain object to encode
     * @param [writer] Writer to encode to
     * @returns Writer
     */
    static encode(message: PrivateDealsV3Api.$Properties, writer?: $protobuf.Writer): $protobuf.Writer;

    /**
     * Decodes a PrivateDealsV3Api message from the specified reader or buffer.
     * @param reader Reader or buffer to decode from
     * @param [length] Message length if known beforehand
     * @returns {PrivateDealsV3Api & PrivateDealsV3Api.$Shape} PrivateDealsV3Api
     * @throws {Error} If the payload is not a reader or valid buffer
     * @throws {$protobuf.util.ProtocolError} If required fields are missing
     */
    static decode(reader: ($protobuf.Reader|Uint8Array), length?: number): PrivateDealsV3Api & PrivateDealsV3Api.$Shape;

    /**
     * Verifies a PrivateDealsV3Api message.
     * @param message Plain object to verify
     * @returns `null` if valid, otherwise the reason why it is not
     */
    static verify(message: { [k: string]: any }): (string|null);

    /**
     * Creates a PrivateDealsV3Api message from a plain object. Also converts values to their respective internal types.
     * @param object Plain object
     * @returns PrivateDealsV3Api
     */
    static fromObject(object: { [k: string]: any }): PrivateDealsV3Api;

    /**
     * Creates a plain object from a PrivateDealsV3Api message. Also converts values to other types if specified.
     * @param message PrivateDealsV3Api
     * @param [options] Conversion options
     * @returns Plain object
     */
    static toObject(message: PrivateDealsV3Api, options?: $protobuf.IConversionOptions): { [k: string]: any };

    /**
     * Converts this PrivateDealsV3Api to JSON.
     * @returns JSON object
     */
    toJSON(): { [k: string]: any };
}

export namespace PrivateDealsV3Api {

    /** Properties of a PrivateDealsV3Api. */
    interface $Properties {

        /** PrivateDealsV3Api price */
        price?: (string|null);

        /** PrivateDealsV3Api quantity */
        quantity?: (string|null);

        /** PrivateDealsV3Api amount */
        amount?: (string|null);

        /** PrivateDealsV3Api tradeType */
        tradeType?: (number|null);

        /** PrivateDealsV3Api isMaker */
        isMaker?: (boolean|null);

        /** PrivateDealsV3Api isSelfTrade */
        isSelfTrade?: (boolean|null);

        /** PrivateDealsV3Api tradeId */
        tradeId?: (string|null);

        /** PrivateDealsV3Api clientOrderId */
        clientOrderId?: (string|null);

        /** PrivateDealsV3Api orderId */
        orderId?: (string|null);

        /** PrivateDealsV3Api feeAmount */
        feeAmount?: (string|null);

        /** PrivateDealsV3Api feeCurrency */
        feeCurrency?: (string|null);

        /** PrivateDealsV3Api time */
        time?: (number|null);

        /** Unknown fields preserved while decoding when enabled */
        $unknowns?: Uint8Array[];
    }

    /** Shape of a PrivateDealsV3Api. */
    type $Shape = PrivateDealsV3Api.$Properties;
}
