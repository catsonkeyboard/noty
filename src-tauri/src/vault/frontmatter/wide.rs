//! Fallback for YAML integers outside the dynamic Value representation. The
//! streaming YAML serializer supports i128/u128; going through Value does not.
use super::{Fields, KNOWN};
use serde::{
    de::{self, MapAccess, SeqAccess, Visitor},
    Deserialize, Deserializer, Serialize,
};
use std::{collections::BTreeMap, fmt};

#[derive(Serialize)]
#[serde(untagged)]
enum Data {
    Null,
    Bool(bool),
    Int(i128),
    UInt(u128),
    Float(f64),
    Text(String),
    List(Vec<Data>),
    Object(BTreeMap<String, Data>),
}

struct ReadData;
impl<'de> Visitor<'de> for ReadData {
    type Value = Data;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a YAML metadata value")
    }
    fn visit_unit<E>(self) -> Result<Data, E> {
        Ok(Data::Null)
    }
    fn visit_bool<E>(self, x: bool) -> Result<Data, E> {
        Ok(Data::Bool(x))
    }
    fn visit_i64<E>(self, x: i64) -> Result<Data, E> {
        Ok(Data::Int(x.into()))
    }
    fn visit_i128<E>(self, x: i128) -> Result<Data, E> {
        Ok(Data::Int(x))
    }
    fn visit_u64<E>(self, x: u64) -> Result<Data, E> {
        Ok(Data::UInt(x.into()))
    }
    fn visit_u128<E>(self, x: u128) -> Result<Data, E> {
        Ok(Data::UInt(x))
    }
    fn visit_f64<E>(self, x: f64) -> Result<Data, E> {
        Ok(Data::Float(x))
    }
    fn visit_str<E>(self, x: &str) -> Result<Data, E> {
        Ok(Data::Text(x.into()))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Data, A::Error> {
        let mut values = Vec::new();
        while let Some(item) = seq.next_element()? {
            values.push(item);
        }
        Ok(Data::List(values))
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Data, A::Error> {
        let mut values = BTreeMap::new();
        while let Some((key, value)) = map.next_entry::<yaml_serde::Value, Data>()? {
            let yaml_serde::Value::String(key) = key else {
                return Err(de::Error::custom("expected text key"));
            };
            if values.insert(key, value).is_some() {
                return Err(de::Error::custom("duplicate key"));
            }
        }
        Ok(Data::Object(values))
    }
}
impl<'de> Deserialize<'de> for Data {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        d.deserialize_any(ReadData)
    }
}

fn mapping(text: &str) -> Option<BTreeMap<String, Data>> {
    match yaml_serde::from_str(text).ok()? {
        Data::Object(map) => Some(map),
        _ => None,
    }
}

pub(super) fn extensions(text: &str) -> Option<String> {
    let mut map = mapping(text)?;
    for key in KNOWN {
        map.remove(key);
    }
    yaml_serde::to_string(&map).ok()
}

pub(super) fn encode(fields: &Fields, text: &str) -> Option<String> {
    #[derive(Serialize)]
    struct Header<'a> {
        #[serde(flatten)]
        fields: &'a Fields,
        #[serde(flatten)]
        other: BTreeMap<String, Data>,
    }
    let other = mapping(text)?;
    if KNOWN.iter().any(|key| other.contains_key(*key)) {
        return None;
    }
    yaml_serde::to_string(&Header { fields, other }).ok()
}
