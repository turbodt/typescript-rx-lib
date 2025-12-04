export interface Subscription {
    unsubscribe(): void;
};
export type Subscriber<T> = (value: T) => void;
export type SubscriberCollection<T> = Set<Subscriber<T>>;
export type SubscriptionCollection = Set<Subscription>;


export interface Publisher<T> {
    subscribe(fn: Subscriber<T>): Subscription;
};
export interface Emitter<T> extends Publisher<T> {
    emit(value: T): void;
};
export interface ReactiveValueReadOnly<T> extends Publisher<T> {
    get value(): T;
}
export interface ReactiveValue<T> extends ReactiveValueReadOnly<T> {
    value: T;
}


export const unsubscribe = (subscription: Subscription): void => subscription.unsubscribe();

export function unsubscribeAll(subscriptions: SubscriptionCollection): void {
    subscriptions.forEach(unsubscribe);
    subscriptions.clear();
}


export function makeEmitter<T>(): Emitter<T> {
    const subscribers: SubscriberCollection<T> = new Set();

    return {
        emit(value: T): void {
            for (const subscriber of subscribers) {
                subscriber(value);
            }
        },
        subscribe(subscriber: Subscriber<T>) {
            subscribers.add(subscriber);
            return {
                unsubscribe: () => subscribers.delete(subscriber)
            };
        }
    };
};


export function makeReactiveValue<T>(initial: T): ReactiveValue<T> {
    let value = initial;
    const emitter = makeEmitter<T>();

    return {
        get value() { return value; },
        set value(v: T) {
            if (v === value) {
                return;
            }
            value = v;
            emitter.emit(v);
        },
        subscribe: emitter.subscribe
    };
};


export function makeReactiveObject<T extends object>(initial: T): ReactiveValue<T> {
    const emitter = makeEmitter<T>();
    let rawValue = initial;

    const proxy = new Proxy<T>(rawValue, {
        set(target, prop, val) {
            const old = (target as any)[prop];
            if (old === val) {
                return true;
            }
            (target as any)[prop] = val;
            emitter.emit(proxy);
            return true;
        },
    });

    return {
        get value() {
            return proxy;
        },
        set value(v: T) {
            if (v === rawValue) {
                return;
            }
            for (const key of Object.keys(rawValue)) {
                rawValue[key as keyof T] = v[key as keyof T];
            };
            emitter.emit(proxy);
        },
        subscribe: emitter.subscribe,
    };
}


export function derivedPublisher<const A extends readonly Publisher<any>[], R>(
    sources: A,
    fn: (value: keyof { [K in keyof A]: A[K] extends Publisher<infer U> ? U : never }) => R
): Publisher<R> {
    const emitter = makeEmitter<R>();
    let subscriberCount = 0;
    const sourceSubscriptions: SubscriptionCollection = new Set();

    const sourceSubscriber: Subscriber<
        keyof { [K in keyof A]: A[K] extends Publisher<infer U> ? U : never }
    > = (value) => emitter.emit(fn(value));

    const subscribeToSources = () => {
        unsubscribeAll(sourceSubscriptions);
        sources.forEach(source => {
            const subscription = source.subscribe(sourceSubscriber);
            sourceSubscriptions.add(subscription);
        });
    };

    const unsubscribeToSources = () => unsubscribeAll(sourceSubscriptions);

    return {
        subscribe(subscriber) {
            if (subscriberCount === 0) {
                subscribeToSources();
            }
            subscriberCount++;

            const subscription = emitter.subscribe(subscriber);

            return {
                unsubscribe: () => {
                    unsubscribe(subscription);

                    subscriberCount--;
                    if (subscriberCount === 0) {
                        unsubscribeToSources();
                    }
                }
            };
        },
    };
}


export function derivedValue<const A extends readonly ReactiveValue<any>[], R>(
    sources: A,
    fn: (...values: {[K in keyof A]: A[K] extends ReactiveValue<infer U> ? U : never }) => R
): ReactiveValue<R> & Subscription {
    const initialValues = sources.map(source => source.value);;
    const value$ = makeReactiveValue(fn(...(initialValues as any)));
    const sourceSubscriptions: SubscriptionCollection = new Set();

    const sourceSubscriber: Subscriber<
        {[K in keyof A]: A[K] extends ReactiveValue<infer U> ? U : never }
    > = (_value) => {
        const currentValues = sources.map(source => source.value);
        value$.value = fn(...(currentValues as any));
    };

    const subscribeToSources = () => {
        unsubscribeAll(sourceSubscriptions);
        sources.forEach(source => {
            const subscription = source.subscribe(sourceSubscriber);
            sourceSubscriptions.add(subscription);
        });
    };

    const unsubscribeToSources = () => unsubscribeAll(sourceSubscriptions);

    const proxy = new Proxy<ReactiveValue<R>>(value$, {
        get: function (target, prop, receiver) {
            if (prop !== "unsubscribe") {
                return Reflect.get(target,prop,receiver);
            }
            unsubscribeToSources();
        },
    }) as ReactiveValue<R> & Subscription;

    subscribeToSources();
    return proxy;
}


export function effect<T>(source: Publisher<T>, fn: (value: T) => void) {
    return source.subscribe(fn);
}
