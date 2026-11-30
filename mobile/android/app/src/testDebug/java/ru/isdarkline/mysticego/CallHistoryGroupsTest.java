package ru.isdarkline.mysticego;
import java.util.Arrays;
import java.util.List;
import org.junit.Test;
import static org.junit.Assert.*;
public class CallHistoryGroupsTest {
    private CallHistoryGroups.Entry row(String n,String key,boolean known,int type,long date){
        return new CallHistoryGroups.Entry(n,"Fixture",key,known,type,date,0);
    }
    @Test public void groupingDoesNotGuessIdentity(){
        List<CallHistoryGroups.Entry> rows=Arrays.asList(row("+46 70 1234567","7",true,3,9),row("+46701234568","7",true,2,8),
            row("1234567",null,false,3,7),row("+46-70-1234567",null,false,3,6),
            row(null,null,false,3,5),row(null,null,false,3,4));
        var groups=CallHistoryGroups.group(rows);
        assertEquals(5,groups.size());assertEquals(2,groups.get(0).entries().size());
        assertEquals(1,groups.get(0).missed(3));
        assertEquals(2,CallHistoryGroups.filter(rows,3,2).stream().filter(x->x.number()==null).count());
        assertEquals(1,CallHistoryGroups.filter(rows,2,1).size());
        assertEquals(4,CallHistoryGroups.filter(rows,3,2).size());
        assertNull(CallHistoryGroups.numberKey("123;456"));
    }
    @Test public void sameFormattedNumberButNotSuffix(){
        var rows=Arrays.asList(row("+46 70 1234567",null,false,3,1),row("+46-70-1234567",null,false,2,2),row("0701234567",null,false,3,3));
        var groups=CallHistoryGroups.group(rows);
        assertEquals(2,groups.size());assertEquals(2,groups.get(1).entries().size());
        assertEquals(2,groups.get(1).newest().date());
    }
}
