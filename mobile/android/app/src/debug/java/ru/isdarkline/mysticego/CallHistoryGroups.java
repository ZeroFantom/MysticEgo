package ru.isdarkline.mysticego;

import java.util.*;

/** No identity guesses from suffixes, names or hidden caller IDs. */
final class CallHistoryGroups {
    private CallHistoryGroups(){}
    record Entry(String number,String name,String contactKey,boolean known,int type,long date,long duration){}
    record Group(List<Entry> entries){
        Entry newest(){return entries.get(0);}
        long missed(int missedType){return entries.stream().filter(e->e.type()==missedType).count();}
    }
    static String numberKey(String value){
        if(value==null)return null;
        String normalized=value.replaceAll("[ ().-]","");
        return PhoneContactCard.validNumber(normalized)?normalized:null;
    }
    static List<Entry> filter(List<Entry> entries,int type,int known){
        return entries.stream().filter(e->(type==0||e.type()==type)&&(known==0||known==1&&e.known()||known==2&&!e.known()))
            .sorted(Comparator.comparingLong(Entry::date).reversed()).collect(java.util.stream.Collectors.toList());
    }
    static List<Group> group(List<Entry> entries){
        Map<String,List<Entry>> result=new LinkedHashMap<>();int unknown=0;
        for(Entry e:filter(entries,0,0)){
            String number=numberKey(e.number());
            String key=number==null?"hidden:"+(unknown++):e.contactKey()!=null?"contact:"+e.contactKey():"number:"+number;
            result.computeIfAbsent(key,k->new ArrayList<>()).add(e);
        }
        return result.values().stream().map(Group::new).collect(java.util.stream.Collectors.toList());
    }
}
